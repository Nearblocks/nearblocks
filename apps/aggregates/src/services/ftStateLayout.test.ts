import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { Knex } from 'nb-knex';

import { startTestDb } from './test-db.js';

const holder = vi.hoisted(() => ({ db: undefined as unknown as Knex }));

vi.mock('#libs/knex', () => ({
  default: new Proxy(() => undefined, {
    apply: (_target, _this, args) =>
      (holder.db as unknown as (...a: unknown[]) => unknown)(...args),
    get: (_target, property) =>
      (holder.db as unknown as Record<string | symbol, unknown>)[property],
  }),
}));

vi.mock('#libs/sentry', () => ({ default: { captureException: vi.fn() } }));

let container: Awaited<ReturnType<typeof startTestDb>>['container'];
let evaluate: (contract: string, until: string) => Promise<void>;
let upsertHolders: (
  db: Knex,
  contract: string,
  prefix: Buffer,
  since: null | string,
) => Promise<void>;

const BASE = 1_700_000_000_000_000_000n;
const UNTIL = String(BASE + 1_000_000_000_000n);
const p = (hex: string) => Buffer.from(hex, 'hex');

type Rows = (table: string) => ReturnType<Knex>;

const rows = (): Rows =>
  holder.db as unknown as (name: string) => ReturnType<Knex> as Rows;

beforeAll(async () => {
  const started = await startTestDb();

  holder.db = started.db;
  container = started.container;
  ({ evaluate, upsertHolders } = await import('#services/ftStateLayout'));
});

afterAll(async () => {
  await holder.db?.destroy();
  await container?.stop();
});

beforeEach(async () => {
  await holder.db.raw(
    'TRUNCATE ft_state_balances, ft_events, ft_state_holders, ft_state_untracked, ft_state_layouts, settings',
  );
  await holder.db.raw('DROP TRIGGER IF EXISTS boom ON ft_state_holders');
});

const balances = async (
  contract: string,
  prefix: string,
  count: number,
  index: number,
  amountOf: (n: number) => number = (n) => n * 10,
) => {
  for (let n = 1; n <= count; n++) {
    await rows()('ft_state_balances').insert({
      absolute_amount: amountOf(n),
      affected_account_id: `acct${n % 7}.near`,
      block_height: 100 + n,
      block_timestamp: String(
        BASE + BigInt(n) * 1_000_000_000n + BigInt(index),
      ),
      contract_account_id: contract,
      index_in_chunk: index,
      key_prefix: p(prefix),
      receipt_id: `${contract}-r${n}-${prefix}`,
      shard_id: 0,
    });
  }
};

const events = async (
  contract: string,
  prefix: string,
  count: number,
  index: number,
) => {
  for (let n = 1; n <= count; n++) {
    await rows()('ft_events').insert({
      affected_account_id: `acct${n % 7}.near`,
      block_timestamp: String(
        BASE + BigInt(n) * 1_000_000_000n + BigInt(index),
      ),
      contract_account_id: contract,
      receipt_id: `${contract}-r${n}-${prefix}`,
    });
  }
};

const prefixOf = (row?: { key_prefix: Buffer | null }) =>
  row?.key_prefix ? row.key_prefix.toString('hex') : null;

const layout = (contract: string) =>
  rows()('ft_state_layouts').where({ contract }).first();

const holders = (contract: string) =>
  rows()('ft_state_holders').where({ contract }).orderBy('account');

describe('evaluate', () => {
  it('decides the balance map over a side map and builds the holders', async () => {
    await balances('tok.near', '00', 60, 1);
    await balances('tok.near', '01', 5, 2, () => 999_999);
    await events('tok.near', '00', 60, 1);

    await evaluate('tok.near', UNTIL);

    const decided = await layout('tok.near');

    expect(decided?.status).toBe('decided');
    expect(prefixOf(decided)).toBe('00');
    expect(await holders('tok.near')).toHaveLength(7);
    expect(
      (await holders('tok.near')).some(
        (row: { amount: string }) => row.amount === '999999',
      ),
    ).toBe(false);
  });

  it('keeps a decided layout when the later result is ambiguous', async () => {
    await balances('tok.near', '00', 60, 1);
    await events('tok.near', '00', 60, 1);
    await evaluate('tok.near', UNTIL);

    await balances('tok.near', '01', 60, 3);
    await rows()('ft_events').del();
    await rows()('ft_state_layouts').update({
      decided_at: holder.db.raw(`NOW() - INTERVAL '3 days'`),
    });

    await evaluate('tok.near', UNTIL);

    const kept = await layout('tok.near');

    expect(kept?.status).toBe('decided');
    expect(prefixOf(kept)).toBe('00');
    expect(await holders('tok.near')).toHaveLength(7);
  });

  it('rolls back the layout when the holders rebuild fails', async () => {
    await balances('boom.near', '00', 60, 1);
    await events('boom.near', '00', 60, 1);
    await holder.db.raw(`
      CREATE OR REPLACE FUNCTION fail_boom() RETURNS TRIGGER AS $$
      BEGIN
        IF NEW.contract = 'boom.near' THEN RAISE EXCEPTION 'boom'; END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql
    `);
    await holder.db.raw(
      'CREATE TRIGGER boom BEFORE INSERT ON ft_state_holders FOR EACH ROW EXECUTE FUNCTION fail_boom()',
    );

    await expect(evaluate('boom.near', UNTIL)).rejects.toThrow('boom');

    expect(await layout('boom.near')).toBeUndefined();
    expect(await holders('boom.near')).toHaveLength(0);
  });

  it('does not expose a contract that stays ambiguous', async () => {
    await balances('even.near', '00', 40, 1);
    await balances('even.near', '01', 40, 2);
    await events('even.near', '00', 20, 1);
    await events('even.near', '01', 20, 2);

    await evaluate('even.near', UNTIL);

    expect((await layout('even.near'))?.status).toBe('ambiguous');
    expect(await holders('even.near')).toHaveLength(0);
  });
});

describe('upsertHolders catch-up', () => {
  it('adds rows written at or after the cursor that were skipped', async () => {
    await balances('tok.near', '00', 20, 1);
    await events('tok.near', '00', 20, 1);
    await evaluate('tok.near', UNTIL);

    await rows()('ft_state_balances').insert({
      absolute_amount: 777,
      affected_account_id: 'late.near',
      block_height: 500,
      block_timestamp: String(BASE + 50_000_000_000n),
      contract_account_id: 'tok.near',
      index_in_chunk: 9,
      key_prefix: p('00'),
      receipt_id: 'late',
      shard_id: 0,
    });

    await upsertHolders(
      holder.db,
      'tok.near',
      p('00'),
      String(BASE + 40_000_000_000n),
    );

    expect(
      (await holders('tok.near')).find(
        (row: { account: string }) => row.account === 'late.near',
      )?.amount,
    ).toBe('777');
  });

  it('keeps holders current while a contract is excluded, so re-including is instant', async () => {
    await balances('tok.near', '00', 20, 1);
    await events('tok.near', '00', 20, 1);
    await evaluate('tok.near', UNTIL);

    await rows()('ft_state_untracked').insert({
      block_height: 0,
      contract: 'tok.near',
      reason: 'manual',
    });
    await rows()('ft_state_balances').insert({
      absolute_amount: 4242,
      affected_account_id: 'during.near',
      block_height: 600,
      block_timestamp: String(BASE + 60_000_000_000n),
      contract_account_id: 'tok.near',
      index_in_chunk: 9,
      key_prefix: p('00'),
      receipt_id: 'during',
      shard_id: 0,
    });

    await upsertHolders(
      holder.db,
      'tok.near',
      p('00'),
      String(BASE + 40_000_000_000n),
    );

    expect(
      (await holders('tok.near')).find(
        (row: { account: string }) => row.account === 'during.near',
      )?.amount,
    ).toBe('4242');
  });

  it('never replaces a holder with an older block', async () => {
    await balances('tok.near', '00', 20, 1);
    await events('tok.near', '00', 20, 1);
    await evaluate('tok.near', UNTIL);

    await rows()('ft_state_holders')
      .where({ account: 'acct1.near', contract: 'tok.near' })
      .update({ amount: 12345, block_height: 9_999_999 });

    await upsertHolders(holder.db, 'tok.near', p('00'), null);

    expect(
      (await holders('tok.near')).find(
        (row: { account: string }) => row.account === 'acct1.near',
      )?.amount,
    ).toBe('12345');
  });
});
