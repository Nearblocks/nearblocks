import { describe, expect, it } from 'vitest';

import {
  assertCursorVersion,
  checkContinuity,
  CURSOR_VERSION,
} from '#libs/continuity';
import { message } from '#testing/helpers';

describe('checkContinuity', () => {
  it('passes on the first block of a fresh run', () => {
    expect(() =>
      checkContinuity(message(10, []).block.header, {
        hash: null,
        height: null,
      }),
    ).not.toThrow();
  });

  it('passes when the previous hash matches', () => {
    expect(() =>
      checkContinuity(message(12, []).block.header, {
        hash: 'hash-11',
        height: 11,
      }),
    ).not.toThrow();
  });

  it('throws when a block was skipped', () => {
    expect(() =>
      checkContinuity(message(13, []).block.header, {
        hash: 'hash-11',
        height: 11,
      }),
    ).toThrow('block 13 does not follow block 11');
  });
});

describe('assertCursorVersion', () => {
  it('accepts a missing cursor', () => {
    expect(() => assertCursorVersion(undefined)).not.toThrow();
    expect(() => assertCursorVersion(null)).not.toThrow();
  });

  it('accepts the current version', () => {
    expect(() =>
      assertCursorVersion({ sync: 10, version: CURSOR_VERSION }),
    ).not.toThrow();
  });

  it('rejects a cursor written by an older indexer', () => {
    expect(() =>
      assertCursorVersion({ sync: 154508231, timestamp: '1' }),
    ).toThrow('run the resync');
  });
});
