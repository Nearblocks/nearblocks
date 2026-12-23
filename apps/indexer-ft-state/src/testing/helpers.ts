import { StateChangeValueView } from 'nb-types';

import {
  CodeAction,
  FTMessage,
  FTOutcome,
  FTShard,
  StateChange,
} from '#types/types';

const leb = (value: number): number[] => {
  const bytes: number[] = [];
  let rest = value;

  do {
    let byte = rest & 0x7f;

    rest >>>= 7;

    if (rest !== 0) byte |= 0x80;

    bytes.push(byte);
  } while (rest !== 0);

  return bytes;
};

const section = (id: number, body: number[]): number[] => [
  id,
  ...leb(body.length),
  ...body,
];

export const wasm = (
  names: string[],
  options: { leading?: boolean } = {},
): Buffer => {
  const exports = [
    ...leb(names.length),
    ...names.flatMap((name) => [
      ...leb(Buffer.byteLength(name)),
      ...Buffer.from(name),
      0,
      0,
    ]),
  ];
  const custom = options.leading ? section(0, [1, 0x61]) : [];

  return Buffer.from([
    0x00,
    0x61,
    0x73,
    0x6d,
    0x01,
    0x00,
    0x00,
    0x00,
    ...custom,
    ...section(7, exports),
  ]);
};

export const FT_NAMES = [
  'ft_transfer',
  'ft_transfer_call',
  'ft_balance_of',
  'ft_total_supply',
];

export const ftCode = (): string => wasm(FT_NAMES).toString('base64');

export const plainCode = (): string =>
  wasm(['new', 'get_value']).toString('base64');

export const borshKey = (prefix: string, account: string): Buffer => {
  const name = Buffer.from(account);
  const length = Buffer.alloc(4);

  length.writeUInt32LE(name.length);

  return Buffer.concat([Buffer.from(prefix, 'hex'), length, name]);
};

export const u128 = (value: bigint): Buffer => {
  const buffer = Buffer.alloc(16);

  buffer.writeBigUInt64LE(value & 0xffffffffffffffffn, 0);
  buffer.writeBigUInt64LE(value >> 64n, 8);

  return buffer;
};

export const update = (
  index: number,
  contract: string,
  key: Buffer,
  value: Buffer,
  receipt = 'receipt',
): StateChange<unknown> => ({
  cause: { receiptHash: receipt, type: 'receipt_processing' },
  change: {
    accountId: contract,
    keyBase64: key.toString('base64'),
    valueBase64: value.toString('base64'),
  },
  index,
  type: StateChangeValueView.DataUpdate,
});

export const deletion = (
  index: number,
  contract: string,
  key: Buffer,
): StateChange<unknown> => ({
  cause: { receiptHash: 'receipt', type: 'receipt_processing' },
  change: { accountId: contract, keyBase64: key.toString('base64') },
  index,
  type: StateChangeValueView.DataDeletion,
});

export const codeUpdate = (
  index: number,
  contract: string,
  codeBase64: string,
): StateChange<unknown> => ({
  cause: { receiptHash: 'receipt', type: 'receipt_processing' },
  change: { accountId: contract, codeBase64 },
  index,
  type: StateChangeValueView.ContractCodeUpdate,
});

export const codeDeletion = (
  index: number,
  contract: string,
): StateChange<unknown> => ({
  cause: { receiptHash: 'receipt', type: 'receipt_processing' },
  change: { accountId: contract },
  index,
  type: StateChangeValueView.ContractCodeDeletion,
});

export const outcome = (
  receiverId: string,
  ...actions: CodeAction[]
): FTOutcome => ({ actions, receiptId: 'receipt', receiverId });

export const shard = (
  shardId: number,
  stateChanges: StateChange<unknown>[],
  receiptExecutionOutcomes: FTOutcome[] = [],
): FTShard => ({ receiptExecutionOutcomes, shardId, stateChanges });

export const message = (
  height: number,
  shards: FTShard[],
  hashes: { hash?: string; prevHash?: string } = {},
): FTMessage => ({
  block: {
    header: {
      hash: hashes.hash ?? `hash-${height}`,
      height,
      prevHash: hashes.prevHash ?? `hash-${height - 1}`,
      timestampNanosec: String(height * 1_000_000_000),
    },
  },
  shards,
});
