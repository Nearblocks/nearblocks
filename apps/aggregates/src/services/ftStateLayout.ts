import { Knex } from 'nb-knex';
import { logger } from 'nb-logger';
import { sleep } from 'nb-utils';

import knex from '#libs/knex';
import {
  decideLayout,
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
const HOLDERS_KEY = 'ft_state_holders';
const HOLDERS_LOCK = 4_120_001;

type Raw<T> = { rows: T[] };

type CountRow = { count: string; key_prefix: Buffer };

const toCounts = (rows: CountRow[]): PrefixCount[] =>
  rows.map((row) => ({ count: Number(row.count), prefix: row.key_prefix }));

const pending = async (): Promise<string[]> => {
  const { rows } = await knex.raw<Raw<{ contract: string }>>(
    `
      SELECT v.contract
      FROM ft_state_verifications v
        LEFT JOIN ft_state_layouts l ON l.contract = v.contract
      WHERE l.contract IS NULL
        OR l.decided_at < NOW() - (
          CASE WHEN l.status = 'decided' THEN INTERVAL '1 day' ELSE INTERVAL '1 hour' END
        )
      ORDER BY l.decided_at ASC NULLS FIRST
      LIMIT ?
    `,
    [BATCH],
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
      SELECT COUNT(*)::TEXT AS total
      FROM (
        SELECT 1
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

export const upsertHolders = async (
  db: Knex,
  contract: string,
  prefix: Buffer,
  since: null | string,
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
        ${since ? 'AND block_timestamp >= ?' : ''}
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
    since ? [contract, prefix, since] : [contract, prefix],
  );
};

export const rebuildHolders = async (
  trx: Knex,
  contract: string,
  prefix: Buffer | null,
) => {
  await trx('ft_state_holders').where('contract', contract).del();

  if (!prefix) return;

  await upsertHolders(trx, contract, prefix, null);
};

const holdersCursor = async (): Promise<null | string> => {
  const settings = await knex('settings').where('key', HOLDERS_KEY).first();

  return (settings?.value?.sync as string | undefined) ?? null;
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
  const changed = !sameLayout(previous, next);
  const since = changed ? await holdersCursor() : null;

  await knex.transaction(async (trx) => {
    await trx.raw('SELECT pg_advisory_xact_lock(?)', [HOLDERS_LOCK]);

    if (changed) await rebuildHolders(trx, contract, next.prefix);

    await trx('ft_state_layouts')
      .insert({
        contract,
        decided_at: knex.fn.now(),
        key_prefix: next.prefix,
        score: next.score.toFixed(6),
        status: next.status,
      })
      .onConflict('contract')
      .merge();
  });

  if (!changed) return;

  if (since && next.prefix)
    await upsertHolders(knex, contract, next.prefix, since);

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

  const contracts = await pending();

  let evaluated = 0;

  for (const contract of contracts) {
    const failedAt = failures.get(contract);

    if (failedAt && Date.now() - failedAt < RETRY_AFTER_MS) continue;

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
