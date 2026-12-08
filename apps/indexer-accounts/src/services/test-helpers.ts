import { Action, Message } from 'nb-neardata';

import { publicKeyFromImplicitAccount } from '#libs/utils';

export const ts = (n: number): string =>
  String(1712163441591948000n + BigInt(n));

export const implicitPublicKey = (accountId: string): string => {
  const key = publicKeyFromImplicitAccount(accountId);

  if (!key) {
    throw new Error(`could not derive public key for ${accountId}`);
  }

  return key;
};

type TestReceipt = {
  actions: Action[];
  receiptId: string;
  receiverId: string;
};

export const oneBlockMessage = (receipts: TestReceipt[]): Message =>
  ({
    block: { header: { height: 1, timestampNanosec: ts(0) } },
    shards: [
      {
        receiptExecutionOutcomes: receipts.map((r) => ({
          executionOutcome: {
            id: r.receiptId,
            outcome: { status: { SuccessValue: '' } },
          },
          receipt: {
            predecessorId: 'relay.near',
            receipt: { Action: { actions: r.actions } },
            receiptId: r.receiptId,
            receiverId: r.receiverId,
          },
        })),
      },
    ],
  }) as unknown as Message;

export const universalStateInit = (
  globalAccountId: string,
  keyBytes: Buffer,
): string => {
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);

    b.writeUInt32LE(n);

    return b;
  };
  const account = Buffer.from(globalAccountId, 'utf8');

  return Buffer.concat([
    Buffer.from([0, 1, 1]),
    u32(account.length),
    account,
    u32(0),
    u32(1),
    Buffer.from([0]),
    keyBytes,
  ]).toString('base64');
};

type TestExternalCall = {
  contractId: string;
  stateInit: null | string;
  status: Record<string, unknown>;
  transactionId: string;
};

export const externalCallMessage = (calls: TestExternalCall[]): Message =>
  ({
    block: { header: { height: 1, timestampNanosec: ts(0) } },
    shards: [
      {
        chunk: {
          transactions: calls.map((c) => ({
            outcome: {
              executionOutcome: {
                id: c.transactionId,
                outcome: { receiptIds: [], status: c.status },
              },
              receipt: null,
            },
            transaction: {
              contractId: c.contractId,
              kind: 'external_call',
              payload: '',
              stateInit: c.stateInit,
              transactionId: c.transactionId,
            },
          })),
        },
        receiptExecutionOutcomes: [],
      },
    ],
  }) as unknown as Message;
