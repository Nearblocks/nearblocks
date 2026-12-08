import { ExecutionOutcomeWithReceipt, Message } from 'nb-neardata';
import { retry } from 'nb-utils';

import config from '#config';
import { hasScheme, isFunctionCallAction } from '#libs/guards';
import { db, dbBase } from '#libs/knex';
import {
  deriveKey,
  ED25519_DOMAIN_ID,
  getRootKeys,
  SECP256K1_DOMAIN_ID,
} from '#libs/mpc';
import { decodeArgs, toRSV } from '#libs/utils';
import {
  MPCSignature,
  MSMpcKey,
  MSReceipt,
  MSSignature,
  Sign,
  SignRequest,
} from '#types/types';

const batchSize = config.insertLimit;
const signers = ['v1.signer', 'v1.signer-prod.testnet'];
const methods = ['sign', 'verify_foreign_transaction'];

export const storeSignature = async (message: Message) => {
  const mpcKeys: MSMpcKey[] = [];
  const receipts: MSReceipt[] = [];
  const signatures: MSSignature[] = [];

  message.shards.forEach((shard) => {
    const chunk = getChunkExecutions(
      message.block.header.timestampNanosec,
      shard.receiptExecutionOutcomes,
    );

    mpcKeys.push(...chunk.mpcKeys);
    receipts.push(...chunk.receipts);
    signatures.push(...chunk.signatures);
  });

  const promises = [];
  const receiptsLength = receipts.length;

  for (let index = 0; index < receiptsLength; index++) {
    receipts[index].event_index = index;
  }

  if (receiptsLength) {
    for (let i = 0; i < receiptsLength; i += batchSize) {
      const batch = receipts.slice(i, i + batchSize);

      promises.push(
        retry(async () => {
          await db('multichain_signatures')
            .insert(batch)
            .onConflict(['receipt_id', 'block_timestamp', 'event_index'])
            .ignore();
        }),
      );
    }
  }

  if (signatures.length) {
    for (let i = 0; i < signatures.length; i++) {
      const signature = signatures[i];

      promises.push(
        retry(async () => {
          await db('multichain_signatures')
            .update({
              r: signature.r,
              s: signature.s,
              scheme: signature.scheme,
              signature: signature.signature,
              v: signature.v,
            })
            .where('account_id', signature.account_id)
            .where('success_receipt_id', signature.success_receipt_id)
            .where('block_timestamp', '<=', signature.block_timestamp)
            .where(
              'block_timestamp',
              '>=',
              String(BigInt(signature.block_timestamp) - 300_000_000_000n), // 5m in ns
            );
        }),
      );
    }
  }

  if (mpcKeys.length) {
    const roots = getRootKeys();
    const dedupedByPublicKey = new Map<
      string,
      MSMpcKey & { public_key: string }
    >();

    for (const mpcKey of mpcKeys) {
      const publicKey = deriveKey(
        mpcKey.domain_id,
        roots,
        mpcKey.account_id,
        mpcKey.path,
      );

      if (!dedupedByPublicKey.has(publicKey)) {
        dedupedByPublicKey.set(publicKey, { ...mpcKey, public_key: publicKey });
      }
    }

    const derivedKeys = [...dedupedByPublicKey.values()];

    for (let i = 0; i < derivedKeys.length; i += batchSize) {
      const batch = derivedKeys.slice(i, i + batchSize);

      promises.push(
        retry(async () => {
          await dbBase('mpc_derived_keys')
            .insert(batch)
            .onConflict('public_key')
            .ignore();
        }),
      );
    }
  }

  await Promise.all(promises);
};

export const getChunkExecutions = (
  blockTimestamp: string,
  executionOutcomes: ExecutionOutcomeWithReceipt[],
) => {
  const mpcKeys: MSMpcKey[] = [];
  const receipts: MSReceipt[] = [];
  const signatures: MSSignature[] = [];

  executionOutcomes.forEach((outcome) => {
    if (signers.includes(outcome.executionOutcome.outcome.executorId)) {
      if (
        'SuccessReceiptId' in outcome.executionOutcome.outcome.status &&
        outcome.receipt &&
        outcome.receipt.receipt &&
        'Action' in outcome.receipt.receipt &&
        outcome.receipt.receipt.Action.authorizationContext !==
          'ExternalContractCall'
      ) {
        const signer = outcome.receipt.receipt.Action.signerId;
        const predecessorId = outcome.receipt.predecessorId;
        const publicKey = outcome.receipt.receipt.Action.signerPublicKey;
        const receiptId = outcome.executionOutcome.id;
        const successReceipt =
          outcome.executionOutcome.outcome.status.SuccessReceiptId;

        outcome.receipt.receipt.Action.actions.forEach((action) => {
          if (
            isFunctionCallAction(action) &&
            methods.includes(action.FunctionCall.methodName)
          ) {
            const args = decodeArgs<Sign>(action.FunctionCall.args);

            if (!publicKey) {
              throw new Error(
                `Missing signer public key for receipt ${receiptId}`,
              );
            }

            receipts.push({
              account_id: signer,
              block_timestamp: blockTimestamp,
              event_index: 0, // will be set later
              path: args?.request?.path ?? null,
              public_key: publicKey,
              receipt_id: receiptId,
              success_receipt_id: successReceipt,
            });

            if (action.FunctionCall.methodName === 'sign') {
              const domainId = resolveMpcDomainId(args?.request);

              if (domainId !== null) {
                mpcKeys.push({
                  account_id: predecessorId,
                  block_timestamp: blockTimestamp,
                  domain_id: domainId,
                  path: args?.request?.path ?? '',
                });
              }
            }

            return;
          }
        });
      }

      if (
        'SuccessValue' in outcome.executionOutcome.outcome.status &&
        outcome.receipt &&
        outcome.receipt.receipt &&
        'Action' in outcome.receipt.receipt
      ) {
        const signer = outcome.receipt.receipt.Action.signerId;
        const successReceipt = outcome.executionOutcome.id;
        const decoded = decodeArgs(
          outcome.executionOutcome.outcome.status.SuccessValue,
        );

        const data = getSignature(decoded);

        if (data) {
          signatures.push({
            ...data,
            account_id: signer,
            block_timestamp: blockTimestamp,
            success_receipt_id: successReceipt,
          });
        }
      }
    }
  });

  return { mpcKeys, receipts, signatures };
};

const resolveMpcDomainId = (request?: SignRequest): null | number => {
  if (request?.domain_id !== undefined) {
    const domainId = Number(request.domain_id);

    return domainId === SECP256K1_DOMAIN_ID || domainId === ED25519_DOMAIN_ID
      ? domainId
      : null;
  }

  if (request?.key_version !== undefined) {
    return SECP256K1_DOMAIN_ID;
  }

  return null;
};

const getSignature = (
  decoded: unknown,
): null | Pick<MSSignature, 'r' | 's' | 'scheme' | 'signature' | 'v'> => {
  if (!decoded || typeof decoded !== 'object') return null;

  if ('signature' in decoded) {
    const signature = decoded.signature;

    if (
      Array.isArray(signature) &&
      signature.every((n) => typeof n === 'number')
    ) {
      return {
        r: null,
        s: null,
        scheme: hasScheme(decoded) ? decoded.scheme : null,
        signature: Buffer.from(signature),
        v: null,
      };
    }

    if (typeof signature === 'object') {
      return getSignature(signature);
    }
  }

  const rsv = toRSV(decoded as MPCSignature);

  if (rsv) {
    return {
      r: Buffer.from(rsv.r, 'hex'),
      s: Buffer.from(rsv.s, 'hex'),
      scheme: hasScheme(decoded) ? decoded.scheme : null,
      signature: null,
      v: rsv.v,
    };
  }

  return null;
};
