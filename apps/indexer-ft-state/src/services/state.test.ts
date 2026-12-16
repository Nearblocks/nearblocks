import { describe, expect, it } from 'vitest';

import { createCodeState } from '#services/code';
import { buildBlock, resolveCandidate } from '#services/state';
import {
  borshKey,
  codeDeletion,
  codeUpdate,
  deletion,
  ftCode,
  message,
  plainCode,
  shard,
  u128,
  update,
} from '#testing/helpers';

const ftState = (...contracts: string[]) =>
  createCodeState(
    contracts.map((subject) => ({
      block_height: 1,
      is_ft: true,
      kind: 'contract' as const,
      ref: null,
      subject,
    })),
  );

describe('buildBlock', () => {
  it('records a balance write that has no event or ft_transfer', () => {
    const state = ftState('wrap.near');
    const key = borshKey('61', 'aiman32.near');
    const result = buildBlock(
      message(99738773, [shard(3, [update(2, 'wrap.near', key, u128(1234n))])]),
      state,
    );

    expect(result.rows).toEqual([
      {
        absolute_amount: '1234',
        affected_account_id: 'aiman32.near',
        block_height: 99738773,
        block_timestamp: String(99738773 * 1_000_000_000),
        contract_account_id: 'wrap.near',
        index_in_chunk: 2,
        key_prefix: Buffer.from('61', 'hex'),
        receipt_id: 'receipt',
        shard_id: 3,
      },
    ]);
    expect(result.contracts).toEqual(new Set(['wrap.near']));
  });

  it('uses the ordinal in the original state change list as the index', () => {
    const state = ftState('t.near');
    const result = buildBlock(
      message(5, [
        shard(0, [
          update(7, 't.near', borshKey('00', 'a.near'), u128(1n)),
          update(41, 't.near', borshKey('00', 'b.near'), u128(2n)),
        ]),
      ]),
      state,
    );

    expect(result.rows.map((row) => row.index_in_chunk)).toEqual([7, 41]);
  });

  it('produces the same rows regardless of which other contracts are FT', () => {
    const changes = [
      update(1, 't.near', borshKey('00', 'a.near'), u128(1n)),
      update(2, 'u.near', borshKey('00', 'a.near'), u128(5n)),
      update(3, 't.near', borshKey('00', 'b.near'), u128(2n)),
    ];
    const only = buildBlock(message(5, [shard(0, changes)]), ftState('t.near'));
    const both = buildBlock(
      message(5, [shard(0, changes)]),
      ftState('t.near', 'u.near'),
    );
    const tokenRows = both.rows.filter(
      (row) => row.contract_account_id === 't.near',
    );

    expect(only.rows).toEqual(tokenRows);
  });

  it('records nothing for contracts that are not classified FT', () => {
    const result = buildBlock(
      message(5, [
        shard(0, [update(0, 'dex.near', borshKey('00', 'a.near'), u128(9n))]),
      ]),
      ftState('t.near'),
    );

    expect(result.rows).toEqual([]);
  });

  it('records every prefix, including side maps', () => {
    const result = buildBlock(
      message(5, [
        shard(0, [
          update(0, 't.near', borshKey('00', 'a.near'), u128(10n)),
          update(1, 't.near', borshKey('01', 'a.near'), u128(3n)),
          update(2, 't.near', borshKey('08', 'b.near'), u128(4n)),
        ]),
      ]),
      ftState('t.near'),
    );

    expect(result.rows.map((row) => row.key_prefix.toString('hex'))).toEqual([
      '00',
      '01',
      '08',
    ]);
  });

  it('records a deletion as zero under its prefix', () => {
    const result = buildBlock(
      message(5, [shard(0, [deletion(0, 't.near', borshKey('61', 'a.near'))])]),
      ftState('t.near'),
    );

    expect(result.rows[0]).toMatchObject({
      absolute_amount: '0',
      affected_account_id: 'a.near',
      key_prefix: Buffer.from('61', 'hex'),
    });
  });

  it('records the deletions of a contract whose code is deleted in the same block', () => {
    const state = ftState('gone.near');
    const result = buildBlock(
      message(5, [
        shard(0, [
          codeDeletion(0, 'gone.near'),
          deletion(1, 'gone.near', borshKey('61', 'a.near')),
          deletion(2, 'gone.near', borshKey('61', 'b.near')),
        ]),
      ]),
      state,
    );

    expect(
      result.rows.map((row) => [
        row.affected_account_id,
        row.absolute_amount,
        row.index_in_chunk,
        row.key_prefix.toString('hex'),
      ]),
    ).toEqual([
      ['a.near', '0', 1, '61'],
      ['b.near', '0', 2, '61'],
    ]);
    expect(result.changes.deletes.size).toBe(1);
    expect(state.contracts.has('gone.near')).toBe(false);
  });

  it('records the deletions of a contract redeployed with other code in the same block', () => {
    const result = buildBlock(
      message(5, [
        shard(0, [
          codeUpdate(0, 'swap.near', plainCode()),
          deletion(1, 'swap.near', borshKey('00', 'a.near')),
        ]),
      ]),
      ftState('swap.near'),
    );

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      absolute_amount: '0',
      affected_account_id: 'a.near',
    });
  });

  it('ignores deletions of a contract that is not classified FT', () => {
    const result = buildBlock(
      message(5, [
        shard(0, [
          codeDeletion(0, 'dex.near'),
          deletion(1, 'dex.near', borshKey('61', 'a.near')),
        ]),
      ]),
      createCodeState([]),
    );

    expect(result.rows).toEqual([]);
  });

  it('ignores values that are not 16 bytes and keys without an account', () => {
    const result = buildBlock(
      message(5, [
        shard(0, [
          update(0, 't.near', borshKey('00', 'a.near'), Buffer.alloc(8)),
          update(1, 't.near', Buffer.from('STATE'), Buffer.alloc(16)),
          update(2, 't.near', Buffer.from('s'), u128(1n)),
        ]),
      ]),
      ftState('t.near'),
    );

    expect(result.rows).toEqual([]);
  });

  it('records raw account name keys under a one byte prefix', () => {
    const state = ftState('m.nearlytrade.near');
    const result = buildBlock(
      message(5, [
        shard(0, [
          update(
            0,
            'm.nearlytrade.near',
            Buffer.from('bwallet.intear.near'),
            u128(77n),
          ),
          update(1, 'm.nearlytrade.near', Buffer.from('s'), u128(1000n)),
          update(2, 'm.nearlytrade.near', Buffer.from('u'), u128(5n)),
          update(
            3,
            'm.nearlytrade.near',
            Buffer.from('m'),
            Buffer.from('{"spec":"ft-1.0.0"}'),
          ),
          deletion(4, 'm.nearlytrade.near', Buffer.from('bgone.near')),
        ]),
      ]),
      state,
    );

    expect(
      result.rows.map((row) => [
        row.affected_account_id,
        row.absolute_amount,
        row.key_prefix.toString('hex'),
        row.index_in_chunk,
      ]),
    ).toEqual([
      ['wallet.intear.near', '77', '62', 0],
      ['gone.near', '0', '62', 4],
    ]);
  });

  it('classifies a deploy before decoding writes in the same block', () => {
    const state = createCodeState([]);
    const result = buildBlock(
      message(5, [
        shard(0, [
          codeUpdate(0, 'new.near', ftCode()),
          update(1, 'new.near', borshKey('00', 'owner.near'), u128(1000n)),
        ]),
      ]),
      state,
    );

    expect(result.rows).toHaveLength(1);
    expect(result.redeployed).toEqual(new Set(['new.near']));
    expect(result.changes.upserts.size).toBe(1);
  });

  it('does not record a contract deployed with other code', () => {
    const result = buildBlock(
      message(5, [
        shard(0, [
          codeUpdate(0, 'dex.near', plainCode()),
          update(1, 'dex.near', borshKey('00', 'a.near'), u128(1n)),
        ]),
      ]),
      createCodeState([]),
    );

    expect(result.rows).toEqual([]);
  });

  it('keeps chain order for two writes to one key in a block', () => {
    const key = borshKey('00', 'a.near');
    const result = buildBlock(
      message(5, [
        shard(0, [
          update(3, 't.near', key, u128(10n), 'r1'),
          update(9, 't.near', key, u128(4n), 'r2'),
        ]),
      ]),
      ftState('t.near'),
    );

    expect(
      result.rows.map((row) => [row.index_in_chunk, row.absolute_amount]),
    ).toEqual([
      [3, '10'],
      [9, '4'],
    ]);
  });
});

describe('resolveCandidate', () => {
  it('decodes a 128-bit amount', () => {
    const amount = 2n ** 100n + 5n;

    expect(
      resolveCandidate(borshKey('00', 'a.near'), u128(amount))?.amount,
    ).toBe(amount);
  });
});
