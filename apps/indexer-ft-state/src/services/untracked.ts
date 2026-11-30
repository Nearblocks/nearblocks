import { Knex } from 'nb-knex';
import { logger } from 'nb-logger';

export const clearUntrackedBatch = async (
  db: Knex,
  contracts: Set<string>,
): Promise<void> => {
  if (!contracts.size) return;

  const removed = await db('ft_state_untracked')
    .whereIn('contract', [...contracts])
    .whereNot('reason', 'manual')
    .del()
    .returning('contract');

  if (!removed.length) return;

  const cleared = removed.map((row) => row.contract);

  await db('ft_state_verifications').whereIn('contract', cleared).update({
    attempts: 0,
    checked_at: null,
    status: 'pending',
  });

  logger.info(`untracked cleared after code change: ${cleared.join(', ')}`);
};
