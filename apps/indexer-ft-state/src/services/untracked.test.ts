import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { Knex } from 'nb-knex';

import { clearUntrackedBatch } from '#services/untracked';

import { startTestDb } from './test-db.js';

let db: Knex;
let container: Awaited<ReturnType<typeof startTestDb>>['container'];

beforeAll(async () => {
  ({ container, db } = await startTestDb());
});

afterAll(async () => {
  await db?.destroy();
  await container?.stop();
});

beforeEach(async () => {
  await db.raw('TRUNCATE ft_state_verifications, ft_state_untracked');
});

const untrack = (contract: string, reason: string) =>
  db('ft_state_untracked').insert({ block_height: 10, contract, reason });

describe('clearUntrackedBatch', () => {
  it('clears redeployed contracts and resets their verification', async () => {
    await db('ft_state_verifications').insert([
      { attempts: 2, contract: 'a.near', status: 'mismatch' },
      { attempts: 2, contract: 'b.near', status: 'mismatch' },
    ]);
    await untrack('a.near', 'not_ft');
    await untrack('b.near', 'not_ft');

    await clearUntrackedBatch(db, new Set(['a.near', 'c.near']));

    expect(await db('ft_state_untracked').pluck('contract')).toEqual([
      'b.near',
    ]);
    expect(
      await db('ft_state_verifications')
        .where('contract', 'a.near')
        .first('status', 'attempts'),
    ).toEqual({ attempts: 0, status: 'pending' });
    expect(
      await db('ft_state_verifications')
        .where('contract', 'b.near')
        .first('status'),
    ).toEqual({ status: 'mismatch' });
  });

  it('keeps manual exclusions when a contract is redeployed', async () => {
    await untrack('manual.near', 'manual');
    await untrack('auto.near', 'not_ft');

    await clearUntrackedBatch(db, new Set(['manual.near', 'auto.near']));

    expect(await db('ft_state_untracked').pluck('contract')).toEqual([
      'manual.near',
    ]);
  });

  it('does nothing for an empty set or unknown contracts', async () => {
    await untrack('a.near', 'not_ft');

    await clearUntrackedBatch(db, new Set());
    await clearUntrackedBatch(db, new Set(['z.near']));

    expect(await db('ft_state_untracked').pluck('contract')).toEqual([
      'a.near',
    ]);
  });
});
