import { describe, expect, it } from 'vitest';

import { Knex } from 'nb-knex';

import { createCodeChanges } from '#services/code';
import { persist } from '#services/persist';
import { pendingContracts } from '#services/roster';
import { message } from '#testing/helpers';
import { BlockResult } from '#types/types';

type Call = { op: string; rows?: unknown; table: string };

const fakeKnex = (failures: number, removed: { contract: string }[] = []) => {
  const calls: Call[] = [];
  let remaining = failures;
  let attempts = 0;

  const builder = (table: string, log: Call[]) => {
    const chain = {
      del: () => {
        log.push({ op: 'del', table });

        return Object.assign(Promise.resolve(), {
          returning: async () => removed,
        });
      },
      ignore: async () => {},
      insert: (rows: unknown) => {
        log.push({ op: 'insert', rows, table });

        return chain;
      },
      merge: async () => {
        if (table === 'settings' && remaining > 0) {
          remaining -= 1;

          throw new Error('settings write failed');
        }
      },
      onConflict: () => chain,
      update: async () => {
        log.push({ op: 'update', table });
      },
      where: () => chain,
      whereIn: () => chain,
      whereNot: () => chain,
    };

    return chain;
  };

  const knex = {
    transaction: async (run: (trx: unknown) => Promise<void>) => {
      attempts += 1;

      const log: Call[] = [];

      await run((table: string) => builder(table, log));

      calls.push(...log);
    },
  } as unknown as Knex;

  return { attempts: () => attempts, calls, knex };
};

const result = (
  contracts: string[],
  redeployed: string[] = [],
): BlockResult => ({
  changes: createCodeChanges(),
  contracts: new Set(contracts),
  redeployed: new Set(redeployed),
  rows: [],
});

const verificationInserts = (calls: Call[]) =>
  calls.filter(
    (call) => call.table === 'ft_state_verifications' && call.op === 'insert',
  );

describe('persist', () => {
  it('inserts verification rows again when the transaction is retried', async () => {
    const fake = fakeKnex(1);

    await persist(fake.knex, message(10, []), result(['retry.near']));

    expect(fake.attempts()).toBe(2);
    expect(verificationInserts(fake.calls)).toHaveLength(1);
    expect(verificationInserts(fake.calls)[0].rows).toEqual([
      { contract: 'retry.near' },
    ]);
    expect(pendingContracts(new Set(['retry.near']))).toEqual([]);
  });

  it('keeps contracts pending when the transaction never commits', async () => {
    const fake = fakeKnex(10);

    await expect(
      persist(fake.knex, message(11, []), result(['failed.near'])),
    ).rejects.toThrow('settings write failed');

    expect(pendingContracts(new Set(['failed.near']))).toEqual(['failed.near']);
  });

  it('does not insert verification rows twice for known contracts', async () => {
    const first = fakeKnex(0);

    await persist(first.knex, message(12, []), result(['known.near']));

    const second = fakeKnex(0);

    await persist(second.knex, message(13, []), result(['known.near']));

    expect(verificationInserts(first.calls)).toHaveLength(1);
    expect(verificationInserts(second.calls)).toHaveLength(0);
  });

  it('writes the cursor with the hash and the version', async () => {
    const fake = fakeKnex(0);

    await persist(fake.knex, message(14, []), result([]));

    const cursor = fake.calls.find(
      (call) => call.table === 'settings' && call.op === 'insert',
    );

    expect(cursor?.rows).toEqual({
      key: 'ft_state',
      value: {
        hash: 'hash-14',
        sync: 14,
        timestamp: String(14 * 1_000_000_000),
        version: 2,
      },
    });
  });

  it('clears untracked redeployed contracts inside the same transaction', async () => {
    const fake = fakeKnex(0, [{ contract: 'redeploy.near' }]);

    await persist(
      fake.knex,
      message(15, []),
      result([], ['redeploy.near', 'other.near']),
    );

    expect(
      fake.calls.some(
        (call) => call.table === 'ft_state_untracked' && call.op === 'del',
      ),
    ).toBe(true);
    expect(
      fake.calls.some(
        (call) =>
          call.table === 'ft_state_verifications' && call.op === 'update',
      ),
    ).toBe(true);
  });

  it('does not clear untracked contracts when the transaction fails', async () => {
    const fake = fakeKnex(10, [{ contract: 'redeploy.near' }]);

    await expect(
      persist(fake.knex, message(16, []), result([], ['redeploy.near'])),
    ).rejects.toThrow();

    expect(
      fake.calls.filter((call) => call.table === 'ft_state_untracked'),
    ).toEqual([]);
  });
});
