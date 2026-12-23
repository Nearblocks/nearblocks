import { describe, expect, it } from 'vitest';

import {
  applyResolved,
  applyShardCode,
  createCodeChanges,
  createCodeState,
  isFtContract,
  resolveGlobals,
} from '#services/code';
import {
  codeDeletion,
  codeUpdate,
  FT_NAMES,
  ftCode,
  message,
  outcome,
  plainCode,
  shard,
  wasm,
} from '#testing/helpers';
import { GlobalFetcher, ResolvedGlobals } from '#types/types';

const run = (
  state: ReturnType<typeof createCodeState>,
  built: ReturnType<typeof shard>,
  height = 10,
  resolved: ResolvedGlobals = new Map(),
) => {
  const changes = createCodeChanges();
  const touched = new Set<string>();

  applyResolved(state, changes, height, resolved);
  applyShardCode(state, changes, height, built, touched);

  return { changes, touched };
};

const fakeFetcher = (codes: Record<string, string>) => {
  const calls: string[] = [];
  const fetcher: GlobalFetcher = {
    byAccount: async (accountId) => {
      calls.push(`account:${accountId}`);

      return codes[`account:${accountId}`];
    },
    byHash: async (hash) => {
      calls.push(`hash:${hash}`);

      return codes[`hash:${hash}`];
    },
  };

  return { calls, fetcher };
};

describe('applyShardCode local code replaced by a global contract', () => {
  const globals = [
    {
      block_height: 1,
      is_ft: true,
      kind: 'global_account' as const,
      ref: null,
      subject: 'g.near',
    },
  ];

  it('keeps the global classification when the old code is deleted in the same block', () => {
    const state = createCodeState(globals);
    const { changes, touched } = run(
      state,
      shard(
        0,
        [codeDeletion(0, 'moved.near')],
        [
          outcome('moved.near', {
            accountId: 'g.near',
            type: 'use_global_account',
          }),
        ],
      ),
    );

    expect(state.contracts.get('moved.near')).toEqual({
      isFt: true,
      ref: 'account:g.near',
    });
    expect(changes.deletes.size).toBe(0);
    expect([...changes.upserts.values()]).toEqual([
      {
        block_height: 10,
        is_ft: true,
        kind: 'contract',
        ref: 'account:g.near',
        subject: 'moved.near',
      },
    ]);
    expect(touched.has('moved.near')).toBe(true);
  });

  it('removes the classification when another receipt deletes the code in the same block', () => {
    const state = createCodeState(globals);
    const { changes } = run(
      state,
      shard(
        0,
        [
          {
            ...codeDeletion(0, 'moved.near'),
            cause: { receiptHash: 'later', type: 'receipt_processing' },
          },
        ],
        [
          outcome('moved.near', {
            accountId: 'g.near',
            type: 'use_global_account',
          }),
        ],
      ),
    );

    expect(isFtContract(state, 'moved.near')).toBe(false);
    expect(changes.deletes.has('contract:moved.near')).toBe(true);
  });

  it('still removes the classification when only the code is deleted', () => {
    const state = createCodeState([
      ...globals,
      {
        block_height: 1,
        is_ft: true,
        kind: 'contract' as const,
        ref: null,
        subject: 'gone.near',
      },
    ]);

    run(state, shard(0, [codeDeletion(0, 'gone.near')]));

    expect(isFtContract(state, 'gone.near')).toBe(false);
  });

  it('does not keep another contract that only loses its code', () => {
    const state = createCodeState([
      ...globals,
      {
        block_height: 1,
        is_ft: true,
        kind: 'contract' as const,
        ref: null,
        subject: 'gone.near',
      },
    ]);

    run(
      state,
      shard(
        0,
        [codeDeletion(0, 'gone.near')],
        [
          outcome('moved.near', {
            accountId: 'g.near',
            type: 'use_global_account',
          }),
        ],
      ),
    );

    expect(isFtContract(state, 'gone.near')).toBe(false);
    expect(isFtContract(state, 'moved.near')).toBe(true);
  });
});

describe('applyShardCode', () => {
  it('classifies a direct deploy of FT code', () => {
    const state = createCodeState([]);
    const { changes, touched } = run(
      state,
      shard(0, [codeUpdate(0, 'token.near', ftCode())]),
    );

    expect(isFtContract(state, 'token.near')).toBe(true);
    expect(touched.has('token.near')).toBe(true);
    expect([...changes.upserts.values()]).toEqual([
      {
        block_height: 10,
        is_ft: true,
        kind: 'contract',
        ref: null,
        subject: 'token.near',
      },
    ]);
  });

  it('does not classify other code and removes a previous FT flag', () => {
    const state = createCodeState([]);

    run(state, shard(0, [codeUpdate(0, 'token.near', ftCode())]));
    const { changes } = run(
      state,
      shard(0, [codeUpdate(0, 'token.near', plainCode())]),
      11,
    );

    expect(isFtContract(state, 'token.near')).toBe(false);
    expect(changes.deletes.size).toBe(1);
  });

  it('treats code that is not wasm as not FT instead of failing', () => {
    const state = createCodeState([]);
    const archive = Buffer.from('!<arch>\n/               0').toString(
      'base64',
    );

    run(state, shard(0, [codeUpdate(0, 'token.near', ftCode())]));
    const { changes } = run(
      state,
      shard(0, [codeUpdate(0, 'token.near', archive)]),
      11,
    );

    expect(isFtContract(state, 'token.near')).toBe(false);
    expect(changes.deletes.size).toBe(1);
    expect(() =>
      run(createCodeState([]), shard(0, [codeUpdate(0, 'junk.near', archive)])),
    ).not.toThrow();
  });

  it('treats empty code as not FT instead of failing', () => {
    const state = createCodeState([]);

    run(state, shard(0, [codeUpdate(0, 'token.near', ftCode())]));
    const { changes } = run(
      state,
      shard(0, [codeUpdate(0, 'token.near', '')]),
      11,
    );

    expect(isFtContract(state, 'token.near')).toBe(false);
    expect(changes.deletes.size).toBe(1);
    expect(() =>
      run(createCodeState([]), shard(0, [codeUpdate(0, 'empty.near', '')])),
    ).not.toThrow();
  });

  it('treats malformed wasm with a valid header as not FT instead of failing', () => {
    const state = createCodeState([]);
    const code = wasm(FT_NAMES);
    const truncated = code.subarray(0, code.length - 6).toString('base64');

    expect(() =>
      run(state, shard(0, [codeUpdate(0, 'broken.near', truncated)])),
    ).not.toThrow();
    expect(isFtContract(state, 'broken.near')).toBe(false);
  });

  it('drops the flag when the contract code is deleted', () => {
    const state = createCodeState([]);

    run(state, shard(0, [codeUpdate(0, 'token.near', ftCode())]));
    run(state, shard(0, [codeDeletion(0, 'token.near')]), 11);

    expect(isFtContract(state, 'token.near')).toBe(false);
  });

  it('classifies contracts that use a resolved global hash', () => {
    const state = createCodeState([]);
    const { changes } = run(
      state,
      shard(
        0,
        [],
        [
          outcome('a.near', { hash: 'h1', type: 'use_global' }),
          outcome('b.near', { hash: 'h2', type: 'use_global' }),
        ],
      ),
      10,
      new Map([
        ['hash:h1', true],
        ['hash:h2', false],
      ]),
    );

    expect(isFtContract(state, 'a.near')).toBe(true);
    expect(isFtContract(state, 'b.near')).toBe(false);
    expect(
      [...changes.upserts.values()]
        .map((row) => `${row.kind}:${row.subject}`)
        .sort(),
    ).toEqual(['contract:a.near', 'global_hash:h1', 'global_hash:h2']);
  });

  it('fails when a used global code was not resolved', () => {
    expect(() =>
      run(
        createCodeState([]),
        shard(0, [], [outcome('a.near', { hash: 'h1', type: 'use_global' })]),
      ),
    ).toThrow('global contract code hash:h1 was not resolved');
  });

  it('requires all three NEP-141 exports', () => {
    const state = createCodeState([]);

    run(
      state,
      shard(0, [
        codeUpdate(
          0,
          'half.near',
          wasm(['ft_transfer', 'ft_balance_of']).toString('base64'),
        ),
      ]),
    );

    expect(isFtContract(state, 'half.near')).toBe(false);
  });

  it('restores state from persisted rows and marks global accounts stale', () => {
    const state = createCodeState([
      {
        block_height: 1,
        is_ft: true,
        kind: 'global_hash',
        ref: null,
        subject: 'h1',
      },
      {
        block_height: 1,
        is_ft: true,
        kind: 'global_account',
        ref: null,
        subject: 'g.near',
      },
      {
        block_height: 1,
        is_ft: true,
        kind: 'contract',
        ref: 'hash:h1',
        subject: 'a.near',
      },
      {
        block_height: 1,
        is_ft: true,
        kind: 'contract',
        ref: null,
        subject: 'b.near',
      },
    ]);

    expect(isFtContract(state, 'a.near')).toBe(true);
    expect(isFtContract(state, 'b.near')).toBe(true);
    expect(isFtContract(state, 'c.near')).toBe(false);
    expect(state.stale.get('g.near')).toBe(0);
  });

  it('queues no delete for contracts that were never classified', () => {
    const state = createCodeState([]);
    const { changes } = run(
      state,
      shard(0, [codeUpdate(0, 'dex.near', plainCode())]),
    );

    expect(changes.deletes.size).toBe(0);
    expect(changes.upserts.size).toBe(0);
  });

  it('queues a delete when a classified contract stops being FT', () => {
    const state = createCodeState([]);

    run(state, shard(0, [codeUpdate(0, 'token.near', ftCode())]));

    const { changes } = run(
      state,
      shard(0, [codeUpdate(0, 'token.near', plainCode())]),
      11,
    );

    expect([...changes.deletes.values()]).toEqual([
      { kind: 'contract', subject: 'token.near' },
    ]);
  });
});

describe('resolveGlobals', () => {
  const use = (receiver: string, ...refs: string[]) =>
    outcome(
      receiver,
      ...refs.map((ref) =>
        ref.startsWith('hash:')
          ? { hash: ref.slice(5), type: 'use_global' as const }
          : { accountId: ref.slice(8), type: 'use_global_account' as const },
      ),
    );

  it('fetches only unknown global codes and classifies them', async () => {
    const state = createCodeState([]);
    const { calls, fetcher } = fakeFetcher({
      'account:g.near': plainCode(),
      'hash:h1': ftCode(),
    });
    const resolved = await resolveGlobals(
      state,
      message(10, [
        shard(
          0,
          [],
          [use('a.near', 'hash:h1'), use('b.near', 'account:g.near')],
        ),
      ]),
      fetcher,
    );

    expect(calls.sort()).toEqual(['account:g.near', 'hash:h1']);
    expect(resolved).toEqual(
      new Map([
        ['account:g.near', false],
        ['hash:h1', true],
      ]),
    );
  });

  it('classifies a global contract with empty code as not FT', async () => {
    const hash = 'GKot5hBsd81kMupNCXHaqbhv3huEbxAFMLnpcX2hniwn';
    const { fetcher } = fakeFetcher({ [`hash:${hash}`]: '' });
    const resolved = await resolveGlobals(
      createCodeState([]),
      message(10, [shard(0, [], [use('a.near', `hash:${hash}`)])]),
      fetcher,
    );

    expect(resolved).toEqual(new Map([[`hash:${hash}`, false]]));
  });

  it('does not fetch codes that are already known', async () => {
    const state = createCodeState([
      {
        block_height: 1,
        is_ft: true,
        kind: 'global_hash',
        ref: null,
        subject: 'h1',
      },
    ]);
    const { calls, fetcher } = fakeFetcher({});

    await resolveGlobals(
      state,
      message(10, [shard(0, [], [use('a.near', 'hash:h1')])]),
      fetcher,
    );

    expect(calls).toEqual([]);
  });

  it('refreshes a redeployed global account after the delay and updates its users', async () => {
    const state = createCodeState([]);
    const first = fakeFetcher({ 'account:g.near': ftCode() });
    const startBlock = message(100, [
      shard(0, [], [use('a.near', 'account:g.near')]),
    ]);

    run(
      state,
      startBlock.shards[0],
      100,
      await resolveGlobals(state, startBlock, first.fetcher),
    );
    expect(isFtContract(state, 'a.near')).toBe(true);

    run(
      state,
      shard(0, [], [outcome('g.near', { type: 'deploy_global_account' })]),
      200,
    );
    expect(state.stale.get('g.near')).toBe(200);

    const second = fakeFetcher({ 'account:g.near': plainCode() });

    expect(
      (await resolveGlobals(state, message(210, []), second.fetcher)).size,
    ).toBe(0);

    const due = message(221, []);
    const resolved = await resolveGlobals(state, due, second.fetcher);

    expect(second.calls).toEqual(['account:g.near']);

    run(state, shard(0, []), 221, resolved);

    expect(isFtContract(state, 'a.near')).toBe(false);
    expect(state.stale.has('g.near')).toBe(false);
  });
});
