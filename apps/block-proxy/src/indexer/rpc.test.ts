import { describe, expect, it } from 'vitest';

import type { IndexerBlock } from './receipts.js';
import { parseJsonPreservingUnsafeIntegers, validateBlock } from './rpc.js';

describe('lossless RPC integer parsing', () => {
  it('retains unsafe integer tokens while leaving strings and safe numbers intact', () => {
    const source =
      '{"safe":9007199254740991,"negative":-9007199254740992,' +
      '"max":18446744073709551615,"text":"height:18446744073709551615"}';
    const result =
      parseJsonPreservingUnsafeIntegers<Record<string, unknown>>(source);
    expect(result.safe).toBe(9007199254740991);
    expect(result.text).toBe('height:18446744073709551615');
    expect(JSON.stringify(result)).toBe(source);
  });
});

describe('indexer block validation', () => {
  const message = (transaction: unknown): IndexerBlock => ({
    block: {
      chunks: [{ height_included: 100, shard_id: 0 }],
      header: {
        hash: 'block',
        height: 100,
        prev_hash: 'previous',
        timestamp_nanosec: '0',
      },
    },
    shards: [
      {
        chunk: {
          transactions: [
            {
              outcome: { execution_outcome: { outcome: { receipt_ids: [] } } },
              transaction: transaction as never,
            },
          ],
        },
        receipt_execution_outcomes: [],
        shard_id: 0,
      },
    ],
    tracked_shards: [0],
  });
  const check = (transaction: unknown) => {
    const value = message(transaction);
    validateBlock(value, value.block);
  };

  it('accepts signed transactions with and without kind', () => {
    expect(() => check({ hash: 'tx' })).not.toThrow();
    expect(() => check({ hash: 'tx', kind: 'signed' })).not.toThrow();
  });

  it('accepts an external call with a transaction id', () => {
    expect(() =>
      check({ kind: 'external_call', transaction_id: 'ecc' }),
    ).not.toThrow();
  });

  it('rejects an external call without a transaction id', () => {
    expect(() => check({ kind: 'external_call' })).toThrow(
      'invalid transaction outcome',
    );
  });

  it('rejects an unknown transaction kind', () => {
    expect(() => check({ hash: 'tx', kind: 'future' })).toThrow(
      'invalid transaction outcome',
    );
  });
});
