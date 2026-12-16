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

type Decision = {
  prefix: Buffer | null;
  score: number;
  status: 'ambiguous' | 'decided';
};

let container: Awaited<ReturnType<typeof startTestDb>>['container'];
let evaluate: (contract: string, until: string) => Promise<void>;
let upsertAccounts: (
  db: Knex,
  contract: string,
  prefix: Buffer,
  after: string,
  upto: null | string,
) => Promise<void>;
let rebuildLayout: (
  contract: string,
  previous: { key_prefix: Buffer | null; status: string } | undefined,
  next: Decision,
  rows?: number,
) => Promise<void>;
let holdersJob: () => Promise<void>;
let pending: (exclude?: string[]) => Promise<string[]>;

const BASE = 1_700_000_000_000_000_000n;
const UNTIL = String(BASE + 1_000_000_000_000n);
const DAY = 86_400_000_000_000n;
const p = (hex: string) => Buffer.from(hex, 'hex');

type Rows = (table: string) => ReturnType<Knex>;

const rows = (): Rows =>
  holder.db as unknown as (name: string) => ReturnType<Knex> as Rows;

beforeAll(async () => {
  const started = await startTestDb();

  holder.db = started.db;
  container = started.container;
  ({ evaluate, pending, rebuildLayout, upsertAccounts } =
    await import('#services/ftStateLayout'));
  ({ holders: holdersJob } = await import('#services/ftState'));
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
  await holder.db.raw('DROP TRIGGER IF EXISTS stale ON ft_state_holders');
  await holder.db.raw('DROP SEQUENCE IF EXISTS once');
  await holder.db.raw('CREATE SEQUENCE once');
});

const reference = async (contract: string, prefix: string) =>
  (
    await holder.db.raw(
      `
        SELECT DISTINCT ON (affected_account_id)
          affected_account_id AS account, absolute_amount::TEXT AS amount
        FROM ft_state_balances
        WHERE contract_account_id = ? AND key_prefix = ?
        ORDER BY affected_account_id, block_timestamp DESC, shard_id DESC, index_in_chunk DESC
      `,
      [contract, p(prefix)],
    )
  ).rows;

const holders = (contract: string) =>
  rows()('ft_state_holders').where({ contract }).orderBy('account');

const stored = async (contract: string) =>
  (await holders(contract)).map((row: { account: string; amount: string }) => ({
    account: row.account,
    amount: row.amount,
  }));

const spread = async (contract: string, prefix: string, days: number) => {
  let index = 0;

  for (let day = 0; day < days; day++) {
    for (let n = 0; n < 6; n++) {
      index += 1;
      await rows()('ft_state_balances').insert({
        absolute_amount: day * 100 + n,
        affected_account_id: `a${(day * 7 + n) % 23}.near`,
        block_height: 1000 + index,
        block_timestamp: String(
          BASE + BigInt(day) * DAY + BigInt(n) * 1_000_000_000n,
        ),
        contract_account_id: contract,
        index_in_chunk: index,
        key_prefix: p(prefix),
        receipt_id: `${contract}-${index}`,
        shard_id: 0,
      });
    }
  }

  return BASE + BigInt(days) * DAY;
};

const decided = (prefix: string): Decision => ({
  prefix: p(prefix),
  score: 1,
  status: 'decided',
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

const failOn = async (condition: string) => {
  await holder.db.raw(`
    CREATE OR REPLACE FUNCTION fail_boom() RETURNS TRIGGER AS $$
    BEGIN
      IF ${condition} THEN RAISE EXCEPTION 'boom'; END IF;
      RETURN NEW;
    END $$ LANGUAGE plpgsql
  `);
  await holder.db.raw(
    'CREATE TRIGGER boom BEFORE INSERT ON ft_state_holders FOR EACH ROW EXECUTE FUNCTION fail_boom()',
  );
};

describe('evaluate', () => {
  it('decides the balance map over a side map and builds the holders', async () => {
    await balances('tok.near', '00', 60, 1);
    await balances('tok.near', '01', 5, 2, () => 999_999);
    await events('tok.near', '00', 60, 1);

    await evaluate('tok.near', UNTIL);

    const row = await layout('tok.near');

    expect(row?.status).toBe('decided');
    expect(prefixOf(row)).toBe('00');
    expect(await holders('tok.near')).toHaveLength(7);
    expect(
      (await holders('tok.near')).some(
        (holderRow: { amount: string }) => holderRow.amount === '999999',
      ),
    ).toBe(false);
  });

  it('counts repeated events of one receipt and account once', async () => {
    await balances('multi.near', '00', 12, 1);

    for (let repeat = 0; repeat < 3; repeat++) {
      await events('multi.near', '00', 12, 1);
    }

    await evaluate('multi.near', UNTIL);

    const row = await layout('multi.near');

    expect(row?.status).toBe('decided');
    expect(prefixOf(row)).toBe('00');
    expect(Number(row?.score)).toBe(1);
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

  it('does not expose a contract that stays ambiguous', async () => {
    await balances('even.near', '00', 40, 1);
    await balances('even.near', '01', 40, 2);
    await events('even.near', '00', 20, 1);
    await events('even.near', '01', 20, 2);

    await evaluate('even.near', UNTIL);

    const row = await layout('even.near');

    expect(row?.status).toBe('ambiguous');
    expect(prefixOf(row)).toBeNull();
    expect(await holders('even.near')).toHaveLength(0);
  });

  it('clears holders left by a stopped rebuild when the layout turns out ambiguous', async () => {
    await balances('left.near', '00', 40, 1);
    await balances('left.near', '01', 40, 2);
    await events('left.near', '00', 20, 1);
    await events('left.near', '01', 20, 2);
    await rows()('ft_state_layouts').insert({
      contract: 'left.near',
      key_prefix: p('00'),
      score: 1,
      status: 'ambiguous',
    });
    await rows()('ft_state_holders').insert({
      account: 'acct1.near',
      amount: 10,
      block_height: 101,
      contract: 'left.near',
    });

    await evaluate('left.near', UNTIL);

    const row = await layout('left.near');

    expect(row?.status).toBe('ambiguous');
    expect(prefixOf(row)).toBeNull();
    expect(await holders('left.near')).toHaveLength(0);
  });
});

describe('rebuild', () => {
  it('builds the same holders as one full query, batch by batch', async () => {
    await spread('big.near', '00', 40);

    await rebuildLayout('big.near', undefined, decided('00'), 7);

    expect(await stored('big.near')).toEqual(await reference('big.near', '00'));
    expect((await layout('big.near'))?.status).toBe('decided');
  });

  it('stays hidden with its target prefix when it stops halfway, then finishes', async () => {
    await spread('half.near', '00', 10);
    await failOn("NEW.contract = 'half.near' AND NEW.account > 'a2'");

    await expect(
      rebuildLayout('half.near', undefined, decided('00'), 5),
    ).rejects.toThrow('boom');

    const stopped = await layout('half.near');

    expect(await holders('half.near')).not.toHaveLength(0);
    expect(stopped?.status).toBe('ambiguous');
    expect(prefixOf(stopped)).toBe('00');

    await holder.db.raw('DROP TRIGGER boom ON ft_state_holders');
    await rebuildLayout('half.near', stopped, decided('00'), 5);

    expect(await stored('half.near')).toEqual(
      await reference('half.near', '00'),
    );
    expect((await layout('half.near'))?.status).toBe('decided');
  });

  it('hides a decided contract while its prefix changes', async () => {
    await balances('tok.near', '00', 20, 1);
    await events('tok.near', '00', 20, 1);
    await evaluate('tok.near', UNTIL);
    await balances('tok.near', '01', 5, 2, () => 999_999);
    await failOn("NEW.contract = 'tok.near'");

    await expect(
      rebuildLayout(
        'tok.near',
        { key_prefix: p('00'), status: 'decided' },
        decided('01'),
      ),
    ).rejects.toThrow('boom');

    expect((await layout('tok.near'))?.status).toBe('ambiguous');

    await holder.db.raw('DROP TRIGGER boom ON ft_state_holders');
    await rebuildLayout('tok.near', await layout('tok.near'), decided('01'));

    expect(prefixOf(await layout('tok.near'))).toBe('01');
    expect(
      (await holders('tok.near')).every(
        (row: { amount: string }) => row.amount === '999999',
      ),
    ).toBe(true);
  });

  it('hides a token left building on another prefix before clearing it', async () => {
    await balances('flip.near', '00', 10, 1);
    await balances('flip.near', '01', 5, 2, () => 999_999);
    await rows()('ft_state_layouts').insert({
      contract: 'flip.near',
      key_prefix: p('00'),
      score: 1,
      status: 'ambiguous',
    });
    await holder.db.raw(`
      CREATE OR REPLACE FUNCTION stale_write() RETURNS TRIGGER AS $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM ft_state_layouts
          WHERE contract = 'flip.near' AND key_prefix = '\\x00'::BYTEA
        ) THEN
          INSERT INTO ft_state_holders (contract, account, amount, block_height)
          VALUES ('flip.near', 'acct1.near', 1, 9999999)
          ON CONFLICT DO NOTHING;
        END IF;
        RETURN NULL;
      END $$ LANGUAGE plpgsql
    `);
    await holder.db.raw(
      'CREATE TRIGGER stale AFTER DELETE ON ft_state_holders FOR EACH STATEMENT EXECUTE FUNCTION stale_write()',
    );

    await rebuildLayout('flip.near', await layout('flip.near'), decided('01'));
    await holder.db.raw('DROP TRIGGER stale ON ft_state_holders');

    expect(prefixOf(await layout('flip.near'))).toBe('01');
    expect(await stored('flip.near')).toEqual(
      await reference('flip.near', '01'),
    );
  });

  it('never replaces a holder with an older block', async () => {
    await balances('tok.near', '00', 20, 1);
    await events('tok.near', '00', 20, 1);
    await evaluate('tok.near', UNTIL);

    await rows()('ft_state_holders')
      .where({ account: 'acct1.near', contract: 'tok.near' })
      .update({ amount: 12345, block_height: 9_999_999 });

    await upsertAccounts(holder.db, 'tok.near', p('00'), '', null);

    expect(
      (await holders('tok.near')).find(
        (row: { account: string }) => row.account === 'acct1.near',
      )?.amount,
    ).toBe('12345');
  });
});

describe('pending', () => {
  it('leaves contracts in backoff out of the pending list', async () => {
    await rows()('ft_state_verifications').del();

    for (let n = 0; n < 30; n++) {
      await rows()('ft_state_verifications').insert({ contract: `p${n}.near` });
    }

    const failing = Array.from({ length: 25 }, (_, n) => `p${n}.near`);
    const listed = await pending(failing);

    expect(listed).toHaveLength(5);
    expect(listed.some((contract) => failing.includes(contract))).toBe(false);
  });
});

describe('holders job', () => {
  const runTo = async (end: bigint) => {
    const cursor = async () =>
      (await rows()('settings').where('key', 'ft_state_holders').first())?.value
        ?.sync;

    for (let i = 0; i < 400 && BigInt((await cursor()) ?? 0) < end; i++) {
      await holdersJob();
    }

    return cursor();
  };

  const indexerAt = async (end: bigint) => {
    await rows()('settings')
      .insert({
        key: 'ft_state',
        value: { timestamp: String(end + 10_000_000_000n) },
      })
      .onConflict('key')
      .merge();
  };

  it('writes contracts that are being built but not plain ambiguous ones', async () => {
    const end = await spread('build.near', '00', 2);

    await balances('plain.near', '00', 5, 3);
    await rows()('ft_state_layouts').insert([
      {
        contract: 'build.near',
        key_prefix: p('00'),
        score: 1,
        status: 'ambiguous',
      },
      {
        contract: 'plain.near',
        key_prefix: null,
        score: 0.5,
        status: 'ambiguous',
      },
    ]);
    await indexerAt(end);

    await runTo(end);

    expect(await stored('build.near')).toEqual(
      await reference('build.near', '00'),
    );
    expect(await holders('plain.near')).toHaveLength(0);
  });

  it('halves the window after a failure and never skips a range', async () => {
    const end = await spread('job.near', '00', 3);

    await rows()('ft_state_layouts').insert({
      contract: 'job.near',
      key_prefix: p('00'),
      score: 1,
      status: 'decided',
    });
    await indexerAt(end);
    await failOn("NEW.contract = 'job.near' AND nextval('once') = 1");

    await holdersJob();

    expect(
      (await rows()('settings').where('key', 'ft_state_holders').first())
        ?.value,
    ).toBeUndefined();

    expect(BigInt(await runTo(end))).toBeGreaterThanOrEqual(end);
    expect(await stored('job.near')).toEqual(await reference('job.near', '00'));
  });
});
