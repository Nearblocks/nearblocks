import { Knex } from 'nb-knex';

import config from '#config';
import { VerificationRow, VerifyStatus } from '#types/types';

const seen = new Set<string>();

export const pendingContracts = (contracts: Set<string>): string[] =>
  [...contracts].filter((contract) => !seen.has(contract));

export const insertContracts = async (
  db: Knex,
  contracts: string[],
): Promise<void> => {
  for (let i = 0; i < contracts.length; i += config.insertLimit) {
    await db('ft_state_verifications')
      .insert(
        contracts
          .slice(i, i + config.insertLimit)
          .map((contract) => ({ contract })),
      )
      .onConflict('contract')
      .ignore();
  }
};

export const markNoted = (contracts: string[]): void => {
  for (const contract of contracts) seen.add(contract);
};

export const claimNext = async (
  db: Knex,
  exclude: string[] = [],
): Promise<null | VerificationRow> => {
  const row = await db('ft_state_verifications as v')
    .join('ft_state_layouts as l', 'l.contract', 'v.contract')
    .where('l.status', 'decided')
    .whereNot('v.status', 'absent')
    .whereNotIn('v.contract', exclude)
    .whereNotExists((builder) =>
      builder
        .select(db.raw('1'))
        .from('ft_state_untracked as u')
        .whereRaw('u.contract = v.contract'),
    )
    .andWhere('v.attempts', '<', config.verifyMaxAttempts)
    .andWhere((builder) =>
      builder
        .whereNull('v.checked_at')
        .orWhere((inner) =>
          inner
            .where('v.status', 'inconclusive')
            .andWhere(
              'v.checked_at',
              '<',
              db.raw(`now() - (? * interval '1 hour')`, [
                config.verifyRecheckHours,
              ]),
            ),
        )
        .orWhere((inner) =>
          inner
            .whereNot('v.status', 'inconclusive')
            .andWhere(
              'v.checked_at',
              '<',
              db.raw(`now() - (? * interval '1 day')`, [
                config.verifyCooldownDays,
              ]),
            ),
        ),
    )
    .orderByRaw('v.checked_at ASC NULLS FIRST')
    .select('v.*')
    .first<VerificationRow>();

  return row ?? null;
};

export const recordVerdict = async (
  db: Knex,
  contract: string,
  update: {
    attempts: number;
    blockHeight: number;
    matched: number;
    mismatched: number;
    samples: number;
    status: VerifyStatus;
  },
): Promise<void> => {
  await db('ft_state_verifications')
    .where('contract', contract)
    .update({
      attempts: update.attempts,
      block_height: update.blockHeight,
      checked_at: db.fn.now(),
      checks: db.raw('checks + 1'),
      matched: update.matched,
      mismatched: update.mismatched,
      samples: update.samples,
      status: update.status,
    });
};
