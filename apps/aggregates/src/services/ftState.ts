import { logger } from 'nb-logger';
import { sleep } from 'nb-utils';

import knex from '#libs/knex';
import { HOLDERS_LOCK } from '#libs/layout';
import Sentry from '#libs/sentry';
import { big, getLimit } from '#libs/utils';

const OFFSET = 3_000_000_000n; // 3s in ns
const TABLE = 'ft_state_holders';
const SOURCE = 'ft_state_balances';
const INDEXER_KEY = 'ft_state';
const MIN_WINDOW = 1_000_000_000n; // 1s in ns

let shrink = 1n;

export const syncFTStateHolders = async () => {
  while (true) {
    await holders();
  }
};

export const holders = async () => {
  try {
    const [settings, first, indexer] = await Promise.all([
      knex('settings').where('key', TABLE).first(),
      knex
        .select('block_timestamp')
        .from(SOURCE)
        .orderBy('block_timestamp', 'asc')
        .limit(1)
        .first(),
      knex('settings').where('key', INDEXER_KEY).first(),
    ]);

    const synced = big(settings?.value?.sync as string);
    const oldest = big(first?.block_timestamp);
    const last = big(indexer?.value?.timestamp as string);

    if (!oldest || !last) {
      logger.warn(`${TABLE}: retrying... ${oldest} - ${last}}`);
      await sleep(600);

      return;
    }

    const start = synced ? synced + 1n : oldest;
    let end = last - OFFSET;
    const full = BigInt(getLimit(start));
    const limit = full / shrink > MIN_WINDOW ? full / shrink : MIN_WINDOW;

    if (end < start) {
      logger.warn(`${TABLE}: retrying... ${start} - ${end}`);
      await sleep(600);

      return;
    }

    if (end - start > limit) end = start + limit;

    logger.info(`${TABLE}: blocks: ${start} - ${end}`);

    await knex.transaction(async (trx) => {
      await trx.raw('SELECT pg_advisory_xact_lock(?)', [HOLDERS_LOCK]);
      await trx.raw(
        `
          INSERT INTO
            ${TABLE} (contract, account, amount, block_height)
          SELECT DISTINCT ON (contract_account_id, affected_account_id)
            contract_account_id AS contract,
            affected_account_id AS account,
            absolute_amount AS amount,
            block_height
          FROM
            ${SOURCE} s
            JOIN ft_state_layouts l
              ON l.contract = s.contract_account_id
              AND l.key_prefix = s.key_prefix
          WHERE
            s.block_timestamp BETWEEN ? AND ?
          ORDER BY
            contract_account_id,
            affected_account_id,
            block_timestamp DESC,
            shard_id DESC,
            index_in_chunk DESC
          ON CONFLICT (contract, account) DO UPDATE
          SET
            amount = EXCLUDED.amount,
            block_height = EXCLUDED.block_height
          WHERE
            EXCLUDED.block_height >= ${TABLE}.block_height
        `,
        [start.toString(), end.toString()],
      );

      await trx('settings')
        .insert({
          key: TABLE,
          value: { sync: end.toString() },
        })
        .onConflict('key')
        .merge();
    });

    if (shrink > 1n) shrink /= 2n;
  } catch (error) {
    if (BigInt(getLimit(0n)) / shrink > MIN_WINDOW) shrink *= 2n;

    logger.error(error, 'syncFTStateHolders');
    Sentry.captureException(error);
    await sleep(5000);
  }
};
