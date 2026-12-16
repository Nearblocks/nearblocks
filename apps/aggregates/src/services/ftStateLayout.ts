import { Knex } from 'nb-knex';
import { logger } from 'nb-logger';
import { sleep } from 'nb-utils';

import knex from '#libs/knex';
import {
  decideLayout,
  HOLDERS_LOCK,
  keepDecided,
  LayoutDecision,
  PrefixCount,
  sameLayout,
} from '#libs/layout';
import Sentry from '#libs/sentry';

const BATCH = 25;
const RETRY_AFTER_MS = 10 * 60 * 1000;

const failures = new Map<string, number>();
const IDLE_MS = 30_000;
const PAUSE_MS = 200;
const EVENT_SAMPLE = 500;
const ACCOUNT_SAMPLE = 5_000;
const INDEXER_KEY = 'ft_state';
const DELETE_BATCH = 20_000;
const BACKFILL_ROWS = 50_000;

type Raw<T> = { rows: T[] };

type CountRow = { count: string; key_prefix: Buffer };

const toCounts = (rows: CountRow[]): PrefixCount[] =>
  rows.map((row) => ({ count: Number(row.count), prefix: row.key_prefix }));

export const pending = async (exclude: string[] = []): Promise<string[]> => {
  const { rows } = await knex.raw<Raw<{ contract: string }>>(
    `
      SELECT v.contract
      FROM ft_state_verifications v
        LEFT JOIN ft_state_layouts l ON l.contract = v.contract
      WHERE (
          l.contract IS NULL
          OR l.decided_at < NOW() - (
            CASE WHEN l.status = 'decided' THEN INTERVAL '1 day' ELSE INTERVAL '1 hour' END
          )
        )
        AND NOT (v.contract = ANY(?::TEXT[]))
      ORDER BY l.decided_at ASC NULLS FIRST
      LIMIT ?
    `,
    [exclude, BATCH],
  );

  return rows.map((row) => row.contract);
};

const cursorTimestamp = async (): Promise<null | string> => {
  const settings = await knex('settings').where('key', INDEXER_KEY).first();

  return (settings?.value?.timestamp as string | undefined) ?? null;
};

const eventCounts = async (contract: string, until: string) => {
  const { rows: totals } = await knex.raw<Raw<{ total: string }>>(
    `
      SELECT COUNT(DISTINCT receipt_id || '|' || affected_account_id)::TEXT AS total
      FROM (
        SELECT receipt_id, affected_account_id
        FROM ft_events
        WHERE contract_account_id = ? AND block_timestamp <= ?
        ORDER BY block_timestamp DESC
        LIMIT ?
      ) e
    `,
    [contract, until, EVENT_SAMPLE],
  );

  const total = Number(totals[0]?.total ?? 0);

  if (!total) return { counts: [], total };

  const { rows } = await knex.raw<Raw<CountRow>>(
    `
      WITH ev AS (
        SELECT block_timestamp, affected_account_id, receipt_id
        FROM ft_events
        WHERE contract_account_id = ? AND block_timestamp <= ?
        ORDER BY block_timestamp DESC
        LIMIT ?
      )
      SELECT
        s.key_prefix,
        COUNT(DISTINCT ev.receipt_id || '|' || ev.affected_account_id)::TEXT AS count
      FROM ev
        JOIN ft_state_balances s
          ON s.contract_account_id = ?
          AND s.affected_account_id = ev.affected_account_id
          AND s.block_timestamp = ev.block_timestamp
          AND s.receipt_id = ev.receipt_id
      GROUP BY s.key_prefix
    `,
    [contract, until, EVENT_SAMPLE, contract],
  );

  return { counts: toCounts(rows), total };
};

const accountCounts = async (contract: string) => {
  const { rows } = await knex.raw<Raw<CountRow>>(
    `
      SELECT key_prefix, COUNT(DISTINCT affected_account_id)::TEXT AS count
      FROM (
        SELECT key_prefix, affected_account_id
        FROM ft_state_balances
        WHERE contract_account_id = ?
        LIMIT ?
      ) s
      GROUP BY key_prefix
    `,
    [contract, ACCOUNT_SAMPLE],
  );

  const { rows: totals } = await knex.raw<Raw<{ total: string }>>(
    `
      SELECT COUNT(DISTINCT affected_account_id)::TEXT AS total
      FROM (
        SELECT affected_account_id
        FROM ft_state_balances
        WHERE contract_account_id = ?
        LIMIT ?
      ) s
    `,
    [contract, ACCOUNT_SAMPLE],
  );

  return { counts: toCounts(rows), total: Number(totals[0]?.total ?? 0) };
};

export const upsertAccounts = async (
  db: Knex,
  contract: string,
  prefix: Buffer,
  after: string,
  upto: null | string,
) => {
  await db.raw(
    `
      INSERT INTO
        ft_state_holders (contract, account, amount, block_height)
      SELECT DISTINCT ON (affected_account_id)
        contract_account_id,
        affected_account_id,
        absolute_amount,
        block_height
      FROM
        ft_state_balances
      WHERE
        contract_account_id = ?
        AND key_prefix = ?
        AND affected_account_id > ?
        ${upto === null ? '' : 'AND affected_account_id <= ?'}
      ORDER BY
        affected_account_id,
        block_timestamp DESC,
        shard_id DESC,
        index_in_chunk DESC
      ON CONFLICT (contract, account) DO UPDATE
      SET
        amount = EXCLUDED.amount,
        block_height = EXCLUDED.block_height
      WHERE
        EXCLUDED.block_height >= ft_state_holders.block_height
    `,
    upto === null ? [contract, prefix, after] : [contract, prefix, after, upto],
  );
};

const nextBound = async (
  contract: string,
  prefix: Buffer,
  after: string,
  rows: number,
): Promise<null | string> => {
  const { rows: found } = await knex.raw<Raw<{ affected_account_id: string }>>(
    `
      SELECT affected_account_id
      FROM ft_state_balances
      WHERE
        contract_account_id = ?
        AND key_prefix = ?
        AND affected_account_id > ?
      ORDER BY affected_account_id
      LIMIT 1 OFFSET ?
    `,
    [contract, prefix, after, rows],
  );

  return found[0]?.affected_account_id ?? null;
};

export const backfillHolders = async (
  contract: string,
  prefix: Buffer,
  rows = BACKFILL_ROWS,
) => {
  let after = '';

  for (;;) {
    const bound = await nextBound(contract, prefix, after, rows);

    await upsertAccounts(knex, contract, prefix, after, bound);

    if (bound === null) return;

    after = bound;
  }
};

export const clearHolders = async (db: Knex, contract: string) => {
  for (;;) {
    const result = await db.raw<{ rowCount: number }>(
      `
        DELETE FROM ft_state_holders
        WHERE
          contract = ?
          AND account IN (
            SELECT account FROM ft_state_holders WHERE contract = ? LIMIT ?
          )
      `,
      [contract, contract, DELETE_BATCH],
    );

    if (!result.rowCount) return;
  }
};

const writeLayout = async (
  db: Knex,
  contract: string,
  layout: LayoutDecision,
) => {
  await db('ft_state_layouts')
    .insert({
      contract,
      decided_at: knex.fn.now(),
      key_prefix: layout.prefix,
      score: layout.score.toFixed(6),
      status: layout.status,
    })
    .onConflict('contract')
    .merge();
};

const writeLocked = async (contract: string, layout: LayoutDecision) => {
  await knex.transaction(async (trx) => {
    await trx.raw('SELECT pg_advisory_xact_lock(?)', [HOLDERS_LOCK]);
    await writeLayout(trx, contract, layout);
  });
};

export const rebuildLayout = async (
  contract: string,
  previous: { key_prefix: Buffer | null; status: string } | undefined,
  next: LayoutDecision,
  rows = BACKFILL_ROWS,
) => {
  if (previous?.key_prefix) {
    await writeLocked(contract, {
      prefix: null,
      score: next.score,
      status: 'ambiguous',
    });
  }

  await clearHolders(knex, contract);

  if (!next.prefix) {
    await writeLayout(knex, contract, next);

    return;
  }

  await writeLocked(contract, { ...next, status: 'ambiguous' });
  await backfillHolders(contract, next.prefix, rows);
  await writeLayout(knex, contract, next);
};

export const evaluate = async (contract: string, until: string) => {
  const [events, accounts] = await Promise.all([
    eventCounts(contract, until),
    accountCounts(contract),
  ]);

  const decision: LayoutDecision = decideLayout({
    accounts: accounts.counts,
    accountTotal: accounts.total,
    events: events.counts,
    eventTotal: events.total,
  });

  const previous = await knex('ft_state_layouts').where({ contract }).first();
  const next = keepDecided(previous, decision);

  if (sameLayout(previous, next)) {
    await writeLayout(knex, contract, next);

    return;
  }

  await rebuildLayout(contract, previous, next);

  logger.info(
    `ft state layout: ${contract}: ${next.status}` +
      (next.prefix ? ` prefix ${next.prefix.toString('hex')}` : '') +
      ` score ${next.score.toFixed(3)}`,
  );
};

const layouts = async (): Promise<number> => {
  const until = await cursorTimestamp();

  if (!until) {
    logger.warn('ft_state_layouts: waiting for the ft state indexer cursor');

    return 0;
  }

  const now = Date.now();

  for (const [contract, failedAt] of failures) {
    if (now - failedAt >= RETRY_AFTER_MS) failures.delete(contract);
  }

  const contracts = await pending([...failures.keys()]);

  let evaluated = 0;

  for (const contract of contracts) {
    try {
      await evaluate(contract, until);
      failures.delete(contract);
      evaluated += 1;
    } catch (error) {
      failures.set(contract, Date.now());
      logger.error(error, `ft state layout: ${contract} failed`);
      Sentry.captureException(error);
    }

    await sleep(PAUSE_MS);
  }

  return evaluated;
};

export const syncFTStateLayouts = async () => {
  for (;;) {
    try {
      const evaluated = await layouts();

      if (!evaluated) await sleep(IDLE_MS);
    } catch (error) {
      logger.error(error, 'syncFTStateLayouts');
      Sentry.captureException(error);
      await sleep(5_000);
    }
  }
};
