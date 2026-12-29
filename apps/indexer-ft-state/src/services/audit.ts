import { Knex } from 'nb-knex';
import { logger } from 'nb-logger';
import { sleep } from 'nb-utils';

import config from '#config';
import { audit } from '#libs/prom';
import { RpcError } from '#libs/rpc';
import sentry from '#libs/sentry';
import { claimNext, recordVerdict } from '#services/roster';
import { AuditRpc, Raw, VerificationRow } from '#types/types';

const NS = 1_000_000_000n;
const HOLDERS_MAX_LAG_NS = 60n * NS;
const DEFER_MS = 10 * 60 * 1000;
const PARALLEL = 3;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789._-';
const REPORT_EVERY_MS = 60_000;
const MAX_REPORTED_FAILURES = 10;

type Sample = {
  account: string;
  expected: bigint;
  source: 'event' | 'holder';
};

type Failure = {
  account: null | string;
  actual: bigint;
  expected: bigint;
  source: 'event' | 'holder' | 'supply';
};

type Snapshot = { count: number; maxHeight: null | number; sum: bigint };

type Window = { block: number; until: string };

type Done = {
  checked: number;
  failures: Failure[];
  kind: 'done';
  supply: bigint;
};

type Outcome =
  | { kind: 'absent' }
  | { kind: 'retry' }
  | { kind: 'skipped' }
  | Done;

const deferred = new Map<string, number>();

const cursorValue = async (db: Knex, key: string) => {
  const row = await db('settings').where('key', key).first();

  return (row?.value ?? {}) as { sync?: number | string; timestamp?: string };
};

export const auditWindow = async (db: Knex): Promise<null | Window> => {
  const [indexer, holders] = await Promise.all([
    cursorValue(db, config.indexerKey),
    cursorValue(db, 'ft_state_holders'),
  ]);

  if (!indexer.timestamp || !holders.sync) return null;

  const now = BigInt(Date.now()) * 1_000_000n;
  const indexed = BigInt(indexer.timestamp);
  const aggregated = BigInt(holders.sync);

  if (now - indexed > BigInt(config.auditMaxLagSeconds) * NS) return null;
  if (indexed - aggregated > HOLDERS_MAX_LAG_NS) return null;

  const { rows } = await db.raw<Raw<{ block_height: string }>>(
    `
      SELECT block_height::TEXT AS block_height
      FROM ft_state_balances
      WHERE block_timestamp <= ?
      ORDER BY block_timestamp DESC
      LIMIT 1
    `,
    [aggregated.toString()],
  );

  if (!rows.length) return null;

  return { block: Number(rows[0].block_height), until: aggregated.toString() };
};

const snapshot = async (db: Knex, contract: string): Promise<Snapshot> => {
  const { rows } = await db.raw<
    Raw<{ count: string; max_height: null | string; sum: string }>
  >(
    `
      SELECT
        COALESCE(SUM(amount), 0)::TEXT AS sum,
        MAX(block_height)::TEXT AS max_height,
        COUNT(*)::TEXT AS count
      FROM ft_state_holders
      WHERE contract = ?
    `,
    [contract],
  );

  return {
    count: Number(rows[0].count),
    maxHeight: rows[0].max_height === null ? null : Number(rows[0].max_height),
    sum: BigInt(rows[0].sum),
  };
};

const randomKey = (length = 3): string => {
  let key = '';

  for (let i = 0; i < length; i++) {
    key += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  }

  return key;
};

const holderAmounts = async (
  db: Knex,
  contract: string,
  accounts: string[],
): Promise<Map<string, bigint>> => {
  if (!accounts.length) return new Map();

  const rows = await db('ft_state_holders')
    .where('contract', contract)
    .whereIn('account', accounts)
    .select('account', 'amount');

  return new Map(rows.map((row) => [row.account, BigInt(row.amount)]));
};

export const drawSamples = async (
  db: Knex,
  contract: string,
  until: string,
  total: number,
): Promise<Sample[]> => {
  const found = new Map<string, Sample>();

  const { rows: events } = await db.raw<Raw<{ account: string }>>(
    `
      SELECT account
      FROM (
        SELECT affected_account_id AS account
        FROM ft_events
        WHERE contract_account_id = ? AND block_timestamp <= ?
        ORDER BY block_timestamp DESC
        LIMIT 100
      ) recent
      GROUP BY account
      ORDER BY RANDOM()
      LIMIT ?
    `,
    [contract, until, Math.ceil(total / 2)],
  );

  const amounts = await holderAmounts(
    db,
    contract,
    events.map((row) => row.account),
  );

  for (const { account } of events) {
    found.set(account, {
      account,
      expected: amounts.get(account) ?? 0n,
      source: 'event',
    });
  }

  const add = (rows: { account: string; amount: string }[]) => {
    for (const row of rows) {
      if (found.size >= total) return;
      if (found.has(row.account)) continue;

      found.set(row.account, {
        account: row.account,
        expected: BigInt(row.amount),
        source: 'holder',
      });
    }
  };

  add(
    await db('ft_state_holders')
      .where('contract', contract)
      .orderBy([{ column: 'amount', order: 'desc' }, 'account'])
      .limit(1)
      .select('account', 'amount'),
  );

  add(
    await db('ft_state_holders')
      .where('contract', contract)
      .andWhere('amount', '0')
      .limit(1)
      .select('account', 'amount'),
  );

  for (let attempt = 0; attempt < 6 && found.size < total; attempt++) {
    add(
      await db('ft_state_holders')
        .where('contract', contract)
        .andWhere('account', '>=', randomKey())
        .orderBy('account')
        .limit(2)
        .select('account', 'amount'),
    );
  }

  return [...found.values()];
};

const inBatches = async <T, R>(
  items: T[],
  size: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> => {
  const results: R[] = [];

  for (let i = 0; i < items.length; i += size) {
    results.push(...(await Promise.all(items.slice(i, i + size).map(run))));
  }

  return results;
};

const compare = async (
  rpc: AuditRpc,
  contract: string,
  block: number,
  held: bigint,
  samples: Sample[],
): Promise<Outcome> => {
  let supply: bigint;

  try {
    supply = await rpc.totalSupply(contract, block);
  } catch (error) {
    if (error instanceof RpcError && error.kind === 'absent') {
      return { kind: 'absent' };
    }

    if (error instanceof RpcError && error.kind === 'unsupported') {
      return { kind: 'skipped' };
    }

    if (error instanceof RpcError && error.kind === 'block') {
      return { kind: 'retry' };
    }

    throw error;
  }

  const results = await inBatches(samples, PARALLEL, async (sample) => {
    try {
      return { actual: await rpc.balanceOf(contract, sample.account, block) };
    } catch (error) {
      if (
        error instanceof RpcError &&
        (error.kind === 'unsupported' || error.kind === 'absent')
      ) {
        return { dropped: true as const };
      }

      if (error instanceof RpcError && error.kind === 'block') {
        return { retry: true as const };
      }

      throw error;
    }
  });

  if (results.some((result) => 'retry' in result)) return { kind: 'retry' };

  const failures: Failure[] = [];
  let checked = 1;

  if (supply !== held) {
    failures.push({
      account: null,
      actual: supply,
      expected: held,
      source: 'supply',
    });
  }

  results.forEach((result, index) => {
    const actual = 'actual' in result ? result.actual : undefined;

    if (actual === undefined) return;

    checked += 1;

    const { account, expected, source } = samples[index];

    if (actual !== expected) {
      failures.push({ account, actual, expected, source });
    }
  });

  if (samples.length && checked === 1) return { kind: 'skipped' };

  return { checked, failures, kind: 'done', supply };
};

const report = async (
  db: Knex,
  job: VerificationRow,
  block: number,
  snap: Snapshot,
  outcome: Done,
) => {
  const layout = await db('ft_state_layouts')
    .where('contract', job.contract)
    .first('key_prefix');

  sentry.captureMessage(`ft state audit: mismatch for ${job.contract}`, {
    extra: {
      block,
      contract: job.contract,
      failures: outcome.failures.slice(0, MAX_REPORTED_FAILURES).map((f) => ({
        account: f.account,
        rpc: f.actual.toString(),
        source: f.source,
        state: f.expected.toString(),
      })),
      holders: snap.count,
      layoutPrefix: layout?.key_prefix
        ? Buffer.from(layout.key_prefix).toString('hex')
        : null,
      rpcSupply: outcome.supply.toString(),
      stateSupply: snap.sum.toString(),
    },
    fingerprint: ['ft-state-audit-mismatch', job.contract],
    level: 'warning',
  });
};

const markAbsent = async (db: Knex, job: VerificationRow) => {
  await recordVerdict(db, job.contract, {
    attempts: job.attempts,
    blockHeight: job.block_height,
    matched: 0,
    mismatched: 0,
    samples: 0,
    status: 'absent',
  });
  audit.auditsTotal.inc({ status: 'absent' });
};

const skip = async (db: Knex, job: VerificationRow) => {
  await recordVerdict(db, job.contract, {
    attempts: job.attempts,
    blockHeight: job.block_height,
    matched: 0,
    mismatched: 0,
    samples: 0,
    status: 'skipped',
  });
  audit.auditsTotal.inc({ status: 'skipped' });
};

const judge = async (
  db: Knex,
  job: VerificationRow,
  block: number,
  snap: Snapshot,
  outcome: Done,
) => {
  const failed = outcome.failures.length;
  const base = {
    blockHeight: block,
    matched: outcome.checked - failed,
    mismatched: failed,
    samples: outcome.checked,
  };

  if (!failed) {
    if (job.status === 'mismatch') {
      logger.info(`${job.contract}: audit matches again at block ${block}`);
    }

    await recordVerdict(db, job.contract, {
      ...base,
      attempts: 0,
      status: 'verified',
    });
    audit.auditsTotal.inc({ status: 'verified' });

    return;
  }

  const confirmed = job.status === 'inconclusive' || job.status === 'mismatch';

  await recordVerdict(db, job.contract, {
    ...base,
    attempts: job.attempts + 1,
    status: confirmed ? 'mismatch' : 'inconclusive',
  });
  audit.auditsTotal.inc({ status: confirmed ? 'mismatch' : 'inconclusive' });

  if (confirmed) await report(db, job, block, snap, outcome);
};

const deferContract = (contract: string) => {
  deferred.set(contract, Date.now() + DEFER_MS);
};

const excluded = (): string[] => {
  const now = Date.now();

  for (const [contract, until] of deferred) {
    if (until <= now) deferred.delete(contract);
  }

  return [...deferred.keys()];
};

export const tick = async (db: Knex, rpc: AuditRpc): Promise<boolean> => {
  const window = await auditWindow(db);

  if (!window) return false;

  const job = await claimNext(db, excluded());

  if (!job) return false;

  const snap = await snapshot(db, job.contract);

  if (!snap.count || (snap.maxHeight ?? 0) > window.block) {
    deferContract(job.contract);

    return true;
  }

  const samples = await drawSamples(
    db,
    job.contract,
    window.until,
    config.auditSamples,
  );
  const outcome = await compare(
    rpc,
    job.contract,
    window.block,
    snap.sum,
    samples,
  );

  if (outcome.kind === 'retry') {
    deferContract(job.contract);

    return true;
  }

  if (outcome.kind === 'absent') {
    await markAbsent(db, job);

    return true;
  }

  if (outcome.kind === 'skipped') {
    await skip(db, job);

    return true;
  }

  await judge(db, job, window.block, snap, outcome);

  return true;
};

const summarize = async (db: Knex) => {
  const [statuses, reasons] = await Promise.all([
    db('ft_state_verifications')
      .select('status')
      .count<{ count: string; status: string }[]>('* as count')
      .groupBy('status'),
    db('ft_state_untracked')
      .select('reason')
      .count<{ count: string; reason: string }[]>('* as count')
      .groupBy('reason'),
  ]);

  audit.statusContracts.reset();
  audit.untrackedContracts.reset();

  for (const row of statuses) {
    audit.statusContracts.set({ status: row.status }, Number(row.count));
  }

  for (const row of reasons) {
    audit.untrackedContracts.set({ reason: row.reason }, Number(row.count));
  }
};

export const syncAudit = async (db: Knex, rpc: AuditRpc): Promise<void> => {
  let reported = 0;

  for (;;) {
    let worked = false;

    if (Date.now() - reported > REPORT_EVERY_MS) {
      reported = Date.now();
      await summarize(db).catch((error) => {
        logger.error(error, 'ft state audit: report failed');
      });
    }

    try {
      worked = await tick(db, rpc);
    } catch (error) {
      logger.error(error, 'ft state audit: tick failed');
      sentry.captureException(error);
    }

    await sleep(
      worked ? config.verifyIntervalMs : config.verifyIntervalMs * 10,
    );
  }
};
