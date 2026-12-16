import { FTStateBalance } from 'nb-types';
import {
  decodeBorshAccountKey,
  decodeBorshString,
  decodeU128LE,
  decodeU128LEAt,
  isAccountId,
  readJsonPath,
} from 'nb-utils';

import { splitAccountKey } from '#libs/decode';
import { isDataDeletion, isDataUpdate } from '#libs/guards';
import { getLayout } from '#libs/layouts';
import {
  applyResolved,
  applyShardCode,
  createCodeChanges,
  isFtContract,
} from '#services/code';
import {
  BlockResult,
  CodeState,
  FTMessage,
  FTShard,
  Layout,
  Resolved,
  ResolvedGlobals,
  StateChange,
  StorageWrite,
} from '#types/types';

const EMPTY_PREFIX = Buffer.alloc(0);

const resolveBorsh = (
  contract: string,
  layout: Layout,
  key: Buffer,
  value: Buffer | null,
): null | Resolved => {
  const account = decodeBorshAccountKey(key, layout.keyPrefix);
  if (account === null) return null;

  if (!isAccountId(account)) {
    throw new Error(
      `contradiction: ${contract} verified borsh layout, key ` +
        `${key.toString('hex')} decoded to an invalid account id`,
    );
  }

  if (value === null) return { account, amount: 0n, prefix: layout.keyPrefix };

  if (layout.valueOffset === null) {
    if (value.length !== 16) {
      throw new Error(
        `contradiction: ${contract} verified borsh layout, key for ` +
          `${account} has value length ${value.length}, expected 16`,
      );
    }

    return { account, amount: decodeU128LE(value), prefix: layout.keyPrefix };
  }

  const amount = decodeU128LEAt(value, layout.valueOffset);

  if (amount === null) {
    throw new Error(
      `contradiction: ${contract} verified borsh layout at value ` +
        `offset ${layout.valueOffset}, key for ${account} has value length ` +
        `${value.length}`,
    );
  }

  return { account, amount, prefix: layout.keyPrefix };
};

const resolveIndexed = (
  contract: string,
  layout: Layout,
  key: Buffer,
  value: Buffer | null,
): null | Resolved => {
  const prefix = layout.keyPrefix;

  if (key.length <= prefix.length) return null;
  if (!key.subarray(0, prefix.length).equals(prefix)) return null;
  if (value === null) return null;

  const decoded = decodeBorshString(value, layout.accountOffset as number);
  if (decoded === null) return null;

  if (!isAccountId(decoded.text)) {
    throw new Error(
      `contradiction: ${contract} verified index layout, key ` +
        `${key.toString('hex')} decoded to an invalid account id`,
    );
  }

  const amount = decodeU128LEAt(
    value,
    decoded.end + (layout.valueOffset as number),
  );

  if (amount === null) {
    throw new Error(
      `contradiction: ${contract} verified index layout at value ` +
        `offset ${layout.valueOffset}, key for ${decoded.text} has value ` +
        `length ${value.length}`,
    );
  }

  return { account: decoded.text, amount, prefix };
};

const resolveJson = (
  contract: string,
  layout: Layout,
  key: Buffer,
  value: Buffer | null,
): null | Resolved => {
  const prefix = layout.keyPrefix;

  if (key.length <= prefix.length) return null;
  if (!key.subarray(0, prefix.length).equals(prefix)) return null;
  if (value === null) return null;

  let parsed: unknown;

  try {
    parsed = JSON.parse(value.toString('utf8'));
  } catch {
    throw new Error(
      `contradiction: ${contract} verified json layout, key ` +
        `${key.toString('utf8')} has a value that is not JSON`,
    );
  }

  const account = readJsonPath(parsed, layout.accountPath as string);
  const amount = readJsonPath(parsed, layout.valuePath as string);

  if (!isAccountId(account)) {
    throw new Error(
      `contradiction: ${contract} verified json layout, path ` +
        `${layout.accountPath} is missing or invalid for key ${key.toString(
          'utf8',
        )}`,
    );
  }

  if (amount === undefined || amount === null) {
    return { account, amount: 0n, prefix };
  }

  if (typeof amount !== 'string' && typeof amount !== 'number') {
    throw new Error(
      `contradiction: ${contract} verified json layout, path ` +
        `${layout.valuePath} has an unexpected value for ${account}`,
    );
  }

  return { account, amount: BigInt(amount), prefix };
};

const resolveStatic = (
  contract: string,
  layout: Layout,
  write: StorageWrite,
): null | Resolved => {
  if (layout.valueEncoding === 'json')
    return resolveJson(contract, layout, write.key, write.value);

  if (layout.keyEncoding === 'index')
    return resolveIndexed(contract, layout, write.key, write.value);

  return resolveBorsh(contract, layout, write.key, write.value);
};

export const resolveCandidate = (
  key: Buffer,
  value: Buffer | null,
): null | Resolved => {
  const split = splitAccountKey(key);

  if (!split) return null;

  if (value === null) {
    return { account: split.account, amount: 0n, prefix: split.prefix };
  }

  if (value.length !== 16) return null;

  return {
    account: split.account,
    amount: decodeU128LE(value),
    prefix: split.prefix,
  };
};

const collectClassifiedDeletions = (
  state: CodeState,
  shards: FTShard[],
): Set<string> => {
  const classified = new Set<string>();

  for (const shard of shards) {
    for (const change of shard.stateChanges as StateChange<unknown>[]) {
      if (!isDataDeletion(change)) continue;

      if (isFtContract(state, change.change.accountId)) {
        classified.add(change.change.accountId);
      }
    }
  }

  return classified;
};

const buildShardRows = (
  state: CodeState,
  shard: FTShard,
  block: FTMessage['block']['header'],
  rows: FTStateBalance[],
  contracts: Set<string>,
  classified: Set<string>,
) => {
  for (const change of shard.stateChanges as StateChange<unknown>[]) {
    const update = isDataUpdate(change);

    if (!update && !isDataDeletion(change)) continue;

    const contract = change.change.accountId;
    const layout = getLayout(contract);

    if (
      !layout &&
      !isFtContract(state, contract) &&
      !(isDataDeletion(change) && classified.has(contract))
    ) {
      continue;
    }

    const write: StorageWrite = {
      causeReceiptHash: change.cause.receiptHash ?? change.cause.transactionId,
      key: Buffer.from(change.change.keyBase64, 'base64'),
      value: update ? Buffer.from(change.change.valueBase64, 'base64') : null,
    };

    const resolved = layout
      ? resolveStatic(contract, layout, write)
      : resolveCandidate(write.key, write.value);

    if (!resolved) continue;

    if (!isAccountId(resolved.account) || !isAccountId(contract)) {
      throw new Error(
        `contradiction: ${contract} produced an invalid account id at block ${block.height}`,
      );
    }

    contracts.add(contract);

    rows.push({
      absolute_amount: resolved.amount.toString(),
      affected_account_id: resolved.account,
      block_height: block.height,
      block_timestamp: block.timestampNanosec,
      contract_account_id: contract,
      index_in_chunk: change.index,
      key_prefix: resolved.prefix.length ? resolved.prefix : EMPTY_PREFIX,
      receipt_id: write.causeReceiptHash ?? null,
      shard_id: shard.shardId,
    });
  }
};

export const buildBlock = (
  message: FTMessage,
  state: CodeState,
  resolved: ResolvedGlobals = new Map(),
): BlockResult => {
  const header = message.block.header;
  const changes = createCodeChanges();
  const redeployed = new Set<string>();
  const contracts = new Set<string>();
  const rows: FTStateBalance[] = [];
  const classified = collectClassifiedDeletions(state, message.shards);

  applyResolved(state, changes, header.height, resolved);

  for (const shard of message.shards) {
    applyShardCode(state, changes, header.height, shard, redeployed);
  }

  for (const shard of message.shards) {
    buildShardRows(state, shard, header, rows, contracts, classified);
  }

  return { changes, contracts, redeployed, rows };
};
