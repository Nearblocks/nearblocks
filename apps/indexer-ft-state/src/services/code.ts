import { Knex } from 'nb-knex';
import { logger } from 'nb-logger';
import { FTStateCode, FTStateCodeKind } from 'nb-types';
import { getCodeHash } from 'nb-utils';

import { isContractCodeDeletion, isContractCodeUpdate } from '#libs/guards';
import { hasWasmHeader, readFunctionExports } from '#libs/wasm';
import {
  CodeAction,
  CodeChanges,
  CodeState,
  FTMessage,
  FTShard,
  GlobalFetcher,
  ResolvedGlobals,
} from '#types/types';

const FT_EXPORTS = ['ft_transfer', 'ft_balance_of', 'ft_total_supply'];
const CACHE_LIMIT = 20_000;
const STALE_DELAY_BLOCKS = 20;

const parsed = new Map<string, boolean>();

const hashRef = (hash: string) => `hash:${hash}`;
const accountRef = (accountId: string) => `account:${accountId}`;
const rowKey = (kind: FTStateCodeKind, subject: string) => `${kind}:${subject}`;

export const createCodeState = (rows: FTStateCode[]): CodeState => {
  const state: CodeState = {
    contracts: new Map(),
    globals: new Map(),
    stale: new Map(),
  };

  for (const row of rows) {
    if (row.kind === 'contract') {
      state.contracts.set(row.subject, { isFt: row.is_ft, ref: row.ref });
    } else if (row.kind === 'global_hash') {
      state.globals.set(hashRef(row.subject), row.is_ft);
    } else {
      state.globals.set(accountRef(row.subject), row.is_ft);
      state.stale.set(row.subject, 0);
    }
  }

  return state;
};

export const loadCodeState = async (db: Knex): Promise<CodeState> =>
  createCodeState(await db('ft_state_codes').select('*'));

export const createCodeChanges = (): CodeChanges => ({
  deletes: new Map(),
  upserts: new Map(),
});

export const isFtContract = (state: CodeState, contract: string): boolean => {
  const entry = state.contracts.get(contract);

  if (!entry) return false;

  if (entry.ref === null) return entry.isFt;

  return state.globals.get(entry.ref) ?? false;
};

export const isFtCode = (codeBase64: string): boolean => {
  const hash = getCodeHash(codeBase64);

  if (!hash) return false;

  const cached = parsed.get(hash);

  if (cached !== undefined) return cached;

  const code = Buffer.from(codeBase64, 'base64');
  let isFt = false;

  if (hasWasmHeader(code)) {
    try {
      const exports = readFunctionExports(code);

      isFt = FT_EXPORTS.every((name) => exports.has(name));
    } catch (error) {
      logger.warn(
        `ft state: ignoring malformed contract code ${hash}: ${error}`,
      );
    }
  }

  if (parsed.size >= CACHE_LIMIT) parsed.clear();

  parsed.set(hash, isFt);

  return isFt;
};

const upsert = (
  changes: CodeChanges,
  blockHeight: number,
  kind: FTStateCodeKind,
  subject: string,
  ref: null | string,
  isFt: boolean,
) => {
  const key = rowKey(kind, subject);

  changes.deletes.delete(key);
  changes.upserts.set(key, {
    block_height: blockHeight,
    is_ft: isFt,
    kind,
    ref,
    subject,
  });
};

const remove = (
  changes: CodeChanges,
  kind: FTStateCodeKind,
  subject: string,
) => {
  const key = rowKey(kind, subject);

  changes.upserts.delete(key);
  changes.deletes.set(key, { kind, subject });
};

const setDirect = (
  state: CodeState,
  changes: CodeChanges,
  blockHeight: number,
  contract: string,
  isFt: boolean,
) => {
  if (isFt) {
    state.contracts.set(contract, { isFt: true, ref: null });
    upsert(changes, blockHeight, 'contract', contract, null, true);

    return;
  }

  if (state.contracts.delete(contract)) remove(changes, 'contract', contract);
};

const setGlobalUse = (
  state: CodeState,
  changes: CodeChanges,
  blockHeight: number,
  contract: string,
  ref: string,
  keepAlways: boolean,
) => {
  const isFt = state.globals.get(ref) ?? false;

  if (isFt || keepAlways) {
    state.contracts.set(contract, { isFt, ref });
    upsert(changes, blockHeight, 'contract', contract, ref, isFt);

    return;
  }

  if (state.contracts.delete(contract)) remove(changes, 'contract', contract);
};

const ensureGlobal = (state: CodeState, ref: string) => {
  if (!state.globals.has(ref)) {
    throw new Error(`global contract code ${ref} was not resolved`);
  }
};

const applyAction = (
  state: CodeState,
  changes: CodeChanges,
  blockHeight: number,
  receiverId: string,
  action: CodeAction,
  touched: Set<string>,
) => {
  if (action.type === 'deploy_global_account') {
    state.stale.set(receiverId, blockHeight);

    return;
  }

  touched.add(receiverId);

  if (action.type === 'use_global') {
    const ref = hashRef(action.hash);

    ensureGlobal(state, ref);
    setGlobalUse(state, changes, blockHeight, receiverId, ref, false);

    return;
  }

  const ref = accountRef(action.accountId);

  ensureGlobal(state, ref);
  setGlobalUse(state, changes, blockHeight, receiverId, ref, true);
};

export const globalRefs = (
  state: CodeState,
  message: FTMessage,
): { accounts: Set<string>; hashes: Set<string> } => {
  const accounts = new Set<string>();
  const hashes = new Set<string>();

  for (const shard of message.shards) {
    for (const outcome of shard.receiptExecutionOutcomes) {
      for (const action of outcome.actions) {
        if (action.type === 'use_global') {
          if (!state.globals.has(hashRef(action.hash))) hashes.add(action.hash);
        } else if (action.type === 'use_global_account') {
          if (!state.globals.has(accountRef(action.accountId))) {
            accounts.add(action.accountId);
          }
        }
      }
    }
  }

  for (const [account, markedAt] of state.stale) {
    if (message.block.header.height - markedAt >= STALE_DELAY_BLOCKS) {
      accounts.add(account);
    }
  }

  return { accounts, hashes };
};

export const resolveGlobals = async (
  state: CodeState,
  message: FTMessage,
  fetcher: GlobalFetcher,
): Promise<ResolvedGlobals> => {
  const { accounts, hashes } = globalRefs(state, message);
  const resolved: ResolvedGlobals = new Map();

  for (const hash of hashes) {
    resolved.set(hashRef(hash), isFtCode(await fetcher.byHash(hash)));
  }

  for (const account of accounts) {
    resolved.set(
      accountRef(account),
      isFtCode(await fetcher.byAccount(account)),
    );
  }

  return resolved;
};

export const applyResolved = (
  state: CodeState,
  changes: CodeChanges,
  blockHeight: number,
  resolved: ResolvedGlobals,
) => {
  for (const [ref, isFt] of resolved) {
    state.globals.set(ref, isFt);

    if (ref.startsWith('hash:')) {
      upsert(changes, blockHeight, 'global_hash', ref.slice(5), null, isFt);
    } else {
      const account = ref.slice(8);

      state.stale.delete(account);
      upsert(changes, blockHeight, 'global_account', account, null, isFt);
    }
  }
};

export const applyShardCode = (
  state: CodeState,
  changes: CodeChanges,
  blockHeight: number,
  shard: FTShard,
  touched: Set<string>,
) => {
  const replaced = new Set<string>();
  const replacedBy = (receiptId: string, contract: string) =>
    `${receiptId}|${contract}`;

  for (const outcome of shard.receiptExecutionOutcomes) {
    for (const action of outcome.actions) {
      applyAction(
        state,
        changes,
        blockHeight,
        outcome.receiverId,
        action,
        touched,
      );

      if (
        action.type === 'use_global' ||
        action.type === 'use_global_account'
      ) {
        replaced.add(replacedBy(outcome.receiptId, outcome.receiverId));
      }
    }
  }

  for (const change of shard.stateChanges) {
    if (isContractCodeUpdate(change)) {
      const contract = change.change.accountId;
      const isFt = isFtCode(change.change.codeBase64);

      touched.add(contract);
      setDirect(state, changes, blockHeight, contract, isFt);
    } else if (isContractCodeDeletion(change)) {
      const contract = change.change.accountId;

      touched.add(contract);

      if (replaced.has(replacedBy(change.cause.receiptHash ?? '', contract))) {
        continue;
      }

      setDirect(state, changes, blockHeight, contract, false);
    }
  }
};

export const hasCodeChanges = (changes: CodeChanges): boolean =>
  changes.upserts.size > 0 || changes.deletes.size > 0;
