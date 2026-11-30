import { Knex } from 'nb-knex';
import { retry } from 'nb-utils';

import config from '#config';
import { CURSOR_VERSION } from '#libs/continuity';
import { hasCodeChanges } from '#services/code';
import { insertContracts, markNoted, pendingContracts } from '#services/roster';
import { clearUntrackedBatch } from '#services/untracked';
import { BlockResult, FTMessage } from '#types/types';

const indexerKey = config.indexerKey;

export const persist = async (
  knex: Knex,
  message: FTMessage,
  result: BlockResult,
): Promise<void> => {
  const header = message.block.header;
  const fresh = pendingContracts(result.contracts);

  await retry(async () => {
    await knex.transaction(async (trx) => {
      for (let i = 0; i < result.rows.length; i += config.insertLimit) {
        await trx('ft_state_balances')
          .insert(result.rows.slice(i, i + config.insertLimit))
          .onConflict(['block_timestamp', 'shard_id', 'index_in_chunk'])
          .ignore();
      }

      if (hasCodeChanges(result.changes)) {
        const upserts = [...result.changes.upserts.values()];

        for (let i = 0; i < upserts.length; i += config.insertLimit) {
          await trx('ft_state_codes')
            .insert(upserts.slice(i, i + config.insertLimit))
            .onConflict(['kind', 'subject'])
            .merge();
        }

        for (const { kind, subject } of result.changes.deletes.values()) {
          await trx('ft_state_codes').where({ kind, subject }).del();
        }
      }

      await insertContracts(trx, fresh);
      await clearUntrackedBatch(trx, result.redeployed);

      await trx('settings')
        .insert({
          key: indexerKey,
          value: {
            hash: header.hash,
            sync: header.height,
            timestamp: header.timestampNanosec,
            version: CURSOR_VERSION,
          },
        })
        .onConflict('key')
        .merge();
    });
  });

  markNoted(fresh);
};
