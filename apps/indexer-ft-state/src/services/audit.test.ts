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

import { RpcError } from '#libs/rpc';
import sentry from '#libs/sentry';
import { AuditRpc } from '#types/types';

import { startTestDb } from './test-db.js';

vi.mock('#libs/prom', () => ({
  audit: {
    auditsTotal: { inc: vi.fn() },
    statusContracts: { reset: vi.fn(), set: vi.fn() },
    untrackedContracts: { reset: vi.fn(), set: vi.fn() },
  },
}));

vi.mock('#libs/sentry', () => ({
  default: { captureException: vi.fn(), captureMessage: vi.fn() },
}));

const BLOCK = 1000;
const NS = 1_000_000_000n;

let db: Knex;
let container: Awaited<ReturnType<typeof startTestDb>>['container'];
let tick: (db: Knex, rpc: AuditRpc) => Promise<boolean>;
let drawSamples: (
  db: Knex,
  contract: string,
  until: string,
  total: number,
) => Promise<{ account: string; expected: bigint; source: string }[]>;
let q: (table: string) => ReturnType<Knex>;

type Fake = {
  balanceErrors: Record<string, RpcError>;
  balances: Record<string, bigint>;
  supply: Record<string, bigint>;
  supplyErrors: Record<string, RpcError>;
};

const fake = (): Fake & { calls: { block: number; kind: string }[] } => ({
  balanceErrors: {},
  balances: {},
  calls: [],
  supply: {},
  supplyErrors: {},
});

const rpcOf = (state: ReturnType<typeof fake>): AuditRpc => ({
  balanceOf: async (contract, account, block) => {
    state.calls.push({ block, kind: 'balance' });

    const failure = state.balanceErrors[`${contract}|${account}`];

    if (failure) throw failure;

    return state.balances[`${contract}|${account}`] ?? 0n;
  },
  probe: async () => {},
  totalSupply: async (contract, block) => {
    state.calls.push({ block, kind: 'supply' });

    const failure = state.supplyErrors[contract];

    if (failure) throw failure;

    return state.supply[contract] ?? 0n;
  },
});

beforeAll(async () => {
  ({ container, db } = await startTestDb());
  q = (table) => (db as unknown as (name: string) => ReturnType<Knex>)(table);
  ({ drawSamples, tick } = await import('#services/audit'));
});

afterAll(async () => {
  await db?.destroy();
  await container?.stop();
});

const live = async (
  options: { holdersLagSeconds?: number; lagSeconds?: number } = {},
) => {
  const { holdersLagSeconds = 5, lagSeconds = 0 } = options;
  const indexed = BigInt(Date.now() - lagSeconds * 1000) * 1_000_000n;
  const aggregated = indexed - BigInt(holdersLagSeconds) * NS;

  await q('settings')
    .insert([
      {
        key: 'ft_state',
        value: { sync: BLOCK, timestamp: indexed.toString() },
      },
      { key: 'ft_state_holders', value: { sync: aggregated.toString() } },
    ])
    .onConflict('key')
    .merge();
  await q('ft_state_balances').insert({
    block_height: BLOCK,
    block_timestamp: (aggregated - NS).toString(),
  });

  return aggregated;
};

type Holder = [account: string, amount: number, height?: number];

const token = async (
  contract: string,
  holders: Holder[],
  options: { events?: string[]; status?: string } = {},
) => {
  await q('ft_state_verifications').insert({
    contract,
    status: options.status ?? 'pending',
  });
  await q('ft_state_layouts').insert({
    contract,
    key_prefix: Buffer.from('00', 'hex'),
    score: 1,
    status: 'decided',
  });

  for (const [account, amount, height] of holders) {
    await q('ft_state_holders').insert({
      account,
      amount,
      block_height: height ?? 900,
      contract,
    });
  }

  for (const account of options.events ?? []) {
    await q('ft_events').insert({
      affected_account_id: account,
      block_timestamp: (BigInt(Date.now()) * 1_000_000n - 20n * NS).toString(),
      contract_account_id: contract,
    });
  }
};

const matching = (
  state: ReturnType<typeof fake>,
  contract: string,
  holders: Holder[],
) => {
  state.supply[contract] = BigInt(holders.reduce((sum, h) => sum + h[1], 0));

  for (const [account, amount] of holders) {
    state.balances[`${contract}|${account}`] = BigInt(amount);
  }
};

const verification = (contract: string) =>
  q('ft_state_verifications').where({ contract }).first();

const sentryCalls = () =>
  vi.mocked(sentry.captureMessage).mock.calls as unknown as [
    string,
    { extra: Record<string, unknown>; fingerprint: string[]; level: string },
  ][];

beforeEach(async () => {
  vi.mocked(sentry.captureMessage).mockClear();
  await db.raw(
    'TRUNCATE ft_state_verifications, ft_state_layouts, ft_state_holders, ft_state_untracked, ft_state_balances, ft_events, settings',
  );
  await live();
});

const HOLDERS: Holder[] = [
  ['a.near', 600],
  ['b.near', 400],
  ['c.near', 0],
];

describe('block-exact audit', () => {
  it('verifies a contract whose supply and samples match, with no ft_meta row', async () => {
    const state = fake();

    await token('wrapish.near', HOLDERS, { events: ['a.near', 'b.near'] });
    matching(state, 'wrapish.near', HOLDERS);

    expect(await tick(db, rpcOf(state))).toBe(true);
    expect(await verification('wrapish.near')).toMatchObject({
      mismatched: 0,
      status: 'verified',
    });
    expect(sentryCalls()).toHaveLength(0);
  });

  it('reads the supply and balances at the block of the aggregator cursor', async () => {
    const state = fake();

    await token('block.near', HOLDERS);
    matching(state, 'block.near', HOLDERS);
    await q('ft_state_balances').insert({
      block_height: 5000,
      block_timestamp: (BigInt(Date.now() + 60_000) * 1_000_000n).toString(),
    });

    await tick(db, rpcOf(state));

    expect(state.calls.length).toBeGreaterThan(1);
    expect(new Set(state.calls.map((call) => call.block))).toEqual(
      new Set([BLOCK]),
    );
  });

  it('flags a supply mismatch once, then reports to Sentry and never untracks', async () => {
    const state = fake();

    await token('bad.near', HOLDERS);
    matching(state, 'bad.near', HOLDERS);
    state.supply['bad.near'] += 64_000n;

    await tick(db, rpcOf(state));

    expect(await verification('bad.near')).toMatchObject({
      attempts: 1,
      status: 'inconclusive',
    });
    expect(sentryCalls()).toHaveLength(0);

    await q('ft_state_verifications')
      .where({ contract: 'bad.near' })
      .update({ checked_at: db.raw(`NOW() - INTERVAL '2 hours'`) });

    await tick(db, rpcOf(state));

    expect((await verification('bad.near')).status).toBe('mismatch');
    expect(await q('ft_state_untracked')).toEqual([]);

    const [[message, context]] = sentryCalls();

    expect(message).toContain('bad.near');
    expect(context.level).toBe('warning');
    expect(context.fingerprint).toEqual([
      'ft-state-audit-mismatch',
      'bad.near',
    ]);
    expect(context.extra).toMatchObject({
      block: BLOCK,
      contract: 'bad.near',
      holders: 3,
      layoutPrefix: '00',
      rpcSupply: '65000',
      stateSupply: '1000',
    });
    expect(context.extra.failures).toEqual([
      { account: null, rpc: '65000', source: 'supply', state: '1000' },
    ]);
  });

  it('catches errors that cancel out: equal supply, one wrong account', async () => {
    const state = fake();

    await token('cancel.near', HOLDERS, { events: ['a.near'] });
    matching(state, 'cancel.near', HOLDERS);
    state.balances['cancel.near|a.near'] = 500n;
    state.balances['cancel.near|b.near'] = 500n;

    await tick(db, rpcOf(state));

    const row = await verification('cancel.near');

    expect(row.status).toBe('inconclusive');
    expect(row.mismatched).toBeGreaterThanOrEqual(1);
  });

  it('catches an account that is in the events but missing from the holders', async () => {
    const state = fake();

    await token('ghost.near', HOLDERS, { events: ['ghost.account.near'] });
    matching(state, 'ghost.near', HOLDERS);
    state.balances['ghost.near|ghost.account.near'] = 500n;

    await tick(db, rpcOf(state));
    await q('ft_state_verifications')
      .where({ contract: 'ghost.near' })
      .update({ checked_at: db.raw(`NOW() - INTERVAL '2 hours'`) });
    await tick(db, rpcOf(state));

    const [[, context]] = sentryCalls();

    expect(context.extra.failures).toContainEqual({
      account: 'ghost.account.near',
      rpc: '500',
      source: 'event',
      state: '0',
    });
  });

  it('verifies again after a mismatch and does not report', async () => {
    const state = fake();

    await token('fixed.near', HOLDERS, { status: 'mismatch' });
    matching(state, 'fixed.near', HOLDERS);
    await q('ft_state_verifications')
      .where({ contract: 'fixed.near' })
      .update({
        attempts: 2,
        checked_at: db.raw(`NOW() - INTERVAL '10 days'`),
      });

    await tick(db, rpcOf(state));

    expect(await verification('fixed.near')).toMatchObject({
      attempts: 0,
      status: 'verified',
    });
    expect(sentryCalls()).toHaveLength(0);
  });

  it('marks a deleted contract absent instead of failing the tick', async () => {
    const state = fake();

    await token('deleted.near', HOLDERS);
    state.supplyErrors['deleted.near'] = new RpcError(
      'absent',
      'UNKNOWN_ACCOUNT',
    );

    await expect(tick(db, rpcOf(state))).resolves.toBe(true);

    expect((await verification('deleted.near')).status).toBe('absent');
    expect(await tick(db, rpcOf(fake()))).toBe(false);
  });

  it('skips a contract whose ft_total_supply is not supported', async () => {
    const state = fake();

    await token('nosupply.near', HOLDERS);
    state.supplyErrors['nosupply.near'] = new RpcError(
      'unsupported',
      'MethodNotFound',
    );

    await tick(db, rpcOf(state));

    expect((await verification('nosupply.near')).status).toBe('skipped');
  });

  it('drops samples that error and skips when every sample errors', async () => {
    const state = fake();

    await token('nobalance.near', HOLDERS);
    matching(state, 'nobalance.near', HOLDERS);

    for (const [account] of HOLDERS) {
      state.balanceErrors[`nobalance.near|${account}`] = new RpcError(
        'unsupported',
        'panic',
      );
    }

    await tick(db, rpcOf(state));

    expect((await verification('nobalance.near')).status).toBe('skipped');
  });

  it('records no verdict on a block error and retries later', async () => {
    const state = fake();

    await token('gc.near', HOLDERS);
    state.supplyErrors['gc.near'] = new RpcError(
      'block',
      'GARBAGE_COLLECTED_BLOCK',
    );

    expect(await tick(db, rpcOf(state))).toBe(true);
    expect(await verification('gc.near')).toMatchObject({
      checked_at: null,
      status: 'pending',
    });
    expect(await tick(db, rpcOf(state))).toBe(false);
  });

  it('defers a contract whose holders are ahead of the audit block', async () => {
    const state = fake();

    await token('ahead.near', [...HOLDERS, ['d.near', 5, BLOCK + 50]]);
    matching(state, 'ahead.near', HOLDERS);

    expect(await tick(db, rpcOf(state))).toBe(true);
    expect(state.calls).toEqual([]);
    expect((await verification('ahead.near')).status).toBe('pending');
  });

  it('waits while the indexer is behind or aggregates have not caught up', async () => {
    const state = fake();

    await token('wait.near', HOLDERS);
    matching(state, 'wait.near', HOLDERS);
    await live({ lagSeconds: 3600 });

    expect(await tick(db, rpcOf(state))).toBe(false);

    await live({ holdersLagSeconds: 3600 });

    expect(await tick(db, rpcOf(state))).toBe(false);
    expect(state.calls).toEqual([]);
    expect((await verification('wait.near')).status).toBe('pending');
  });

  it('ignores contracts without a decided layout', async () => {
    await token('nolayout.near', HOLDERS);
    await q('ft_state_layouts').where({ contract: 'nolayout.near' }).del();

    expect(await tick(db, rpcOf(fake()))).toBe(false);
  });

  it('does not audit a manually excluded contract', async () => {
    const state = fake();

    await token('excluded.near', HOLDERS);
    matching(state, 'excluded.near', HOLDERS);
    state.supply['excluded.near'] += 1n;
    await q('ft_state_untracked').insert({
      block_height: 0,
      contract: 'excluded.near',
      reason: 'manual',
    });

    expect(await tick(db, rpcOf(state))).toBe(false);
    expect(state.calls).toHaveLength(0);
    expect(sentryCalls()).toHaveLength(0);

    await q('ft_state_untracked').where({ contract: 'excluded.near' }).del();

    expect(await tick(db, rpcOf(state))).toBe(true);
    expect((await verification('excluded.near')).status).toBe('inconclusive');
  });
});

describe('drawSamples', () => {
  it('mixes recent event accounts with the top and zero holders', async () => {
    const until = await live();

    await token('mix.near', HOLDERS, { events: ['b.near', 'x.near'] });

    const samples = await drawSamples(db, 'mix.near', until.toString(), 6);
    const byAccount = Object.fromEntries(
      samples.map((sample) => [sample.account, sample]),
    );

    expect(byAccount['x.near']).toMatchObject({
      expected: 0n,
      source: 'event',
    });
    expect(byAccount['b.near']).toMatchObject({
      expected: 400n,
      source: 'event',
    });
    expect(byAccount['a.near'].expected).toBe(600n);
    expect(byAccount['c.near'].expected).toBe(0n);
    expect(new Set(samples.map((sample) => sample.account)).size).toBe(
      samples.length,
    );
  });

  it('ignores events newer than the aggregator cursor', async () => {
    const until = await live();

    await token('late.near', HOLDERS);
    await q('ft_events').insert({
      affected_account_id: 'future.near',
      block_timestamp: (until + 30n * NS).toString(),
      contract_account_id: 'late.near',
    });

    const samples = await drawSamples(db, 'late.near', until.toString(), 6);

    expect(samples.map((sample) => sample.account)).not.toContain(
      'future.near',
    );
  });
});
