import { describe, expect, it } from 'vitest';

import {
  decideFromAccounts,
  decideFromEvents,
  decideLayout,
  keepDecided,
  sameLayout,
} from '#libs/layout';

const p = (hex: string) => Buffer.from(hex, 'hex');

describe('decideFromEvents', () => {
  it('picks the balance map over a staked map', () => {
    const decision = decideFromEvents(
      [
        { count: 480, prefix: p('74') },
        { count: 12, prefix: p('61') },
      ],
      500,
    );

    expect(decision.status).toBe('decided');
    expect(decision.prefix).toEqual(p('74'));
    expect(decision.score).toBeCloseTo(0.96);
  });

  it('stays ambiguous when two prefixes match equally', () => {
    const decision = decideFromEvents(
      [
        { count: 250, prefix: p('00') },
        { count: 250, prefix: p('01') },
      ],
      500,
    );

    expect(decision.status).toBe('ambiguous');
    expect(decision.prefix).toBeNull();
  });

  it('stays ambiguous when no prefix reaches the minimum score', () => {
    expect(
      decideFromEvents([{ count: 100, prefix: p('00') }], 500).status,
    ).toBe('ambiguous');
  });

  it('is ambiguous without matches', () => {
    expect(decideFromEvents([], 500)).toEqual({
      prefix: null,
      score: 0,
      status: 'ambiguous',
    });
  });
});

describe('decideFromAccounts', () => {
  it('decides a dominant prefix with enough accounts', () => {
    expect(
      decideFromAccounts([{ count: 10, prefix: p('61') }], 10).status,
    ).toBe('decided');
  });

  it('needs a minimum number of accounts', () => {
    expect(decideFromAccounts([{ count: 2, prefix: p('61') }], 2).status).toBe(
      'ambiguous',
    );
  });

  it('rejects a split between prefixes', () => {
    expect(
      decideFromAccounts(
        [
          { count: 6, prefix: p('00') },
          { count: 5, prefix: p('01') },
        ],
        10,
      ).status,
    ).toBe('ambiguous');
  });
});

describe('decideLayout', () => {
  it('uses events when there are enough of them', () => {
    const decision = decideLayout({
      accounts: [{ count: 10, prefix: p('61') }],
      accountTotal: 10,
      events: [{ count: 90, prefix: p('00') }],
      eventTotal: 100,
    });

    expect(decision.prefix).toEqual(p('00'));
  });

  it('falls back to account counts for contracts with few events', () => {
    const decision = decideLayout({
      accounts: [{ count: 10, prefix: p('61') }],
      accountTotal: 10,
      events: [{ count: 3, prefix: p('00') }],
      eventTotal: 3,
    });

    expect(decision.prefix).toEqual(p('61'));
  });
});

describe('sameLayout', () => {
  it('detects an unchanged decision', () => {
    expect(
      sameLayout(
        { key_prefix: p('74'), status: 'decided' },
        { prefix: p('74'), score: 1, status: 'decided' },
      ),
    ).toBe(true);
  });

  it('detects a changed prefix and a first decision', () => {
    expect(
      sameLayout(
        { key_prefix: p('74'), status: 'decided' },
        { prefix: p('61'), score: 1, status: 'decided' },
      ),
    ).toBe(false);
    expect(
      sameLayout(undefined, { prefix: null, score: 0, status: 'ambiguous' }),
    ).toBe(false);
  });

  it('treats repeated ambiguity as unchanged', () => {
    expect(
      sameLayout(
        { key_prefix: null, status: 'ambiguous' },
        { prefix: null, score: 0.4, status: 'ambiguous' },
      ),
    ).toBe(true);
  });
});

describe('keepDecided', () => {
  const decided = { key_prefix: p('74'), score: '0.960000', status: 'decided' };

  it('keeps a decided layout when the new result is ambiguous', () => {
    expect(
      keepDecided(decided, { prefix: null, score: 0.2, status: 'ambiguous' }),
    ).toEqual({ prefix: p('74'), score: 0.96, status: 'decided' });
  });

  it('switches to a different decided prefix', () => {
    expect(
      keepDecided(decided, { prefix: p('61'), score: 0.9, status: 'decided' }),
    ).toEqual({ prefix: p('61'), score: 0.9, status: 'decided' });
  });

  it('passes through the first decision and repeated ambiguity', () => {
    expect(
      keepDecided(undefined, { prefix: null, score: 0, status: 'ambiguous' }),
    ).toEqual({ prefix: null, score: 0, status: 'ambiguous' });
    expect(
      keepDecided(
        { key_prefix: null, score: '0', status: 'ambiguous' },
        { prefix: null, score: 0.3, status: 'ambiguous' },
      ),
    ).toEqual({ prefix: null, score: 0.3, status: 'ambiguous' });
  });
});
