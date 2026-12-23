import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { camelCaseKeys, Message } from 'nb-neardata';

import { createCodeState } from '#services/code';
import { extractMessage } from '#services/extract';
import { buildBlock } from '#services/state';

const fixture = (name: string): Message =>
  camelCaseKeys(
    JSON.parse(
      readFileSync(
        fileURLToPath(new URL(`../testing/${name}`, import.meta.url)),
        'utf8',
      ),
    ),
  ) as Message;

const ftState = (contract: string) =>
  createCodeState([
    {
      block_height: 1,
      is_ft: true,
      kind: 'contract',
      ref: null,
      subject: contract,
    },
  ]);

const withActions = (actions: unknown[], success = true): Message =>
  camelCaseKeys({
    block: {
      header: {
        hash: 'h2',
        height: 2,
        prev_hash: 'h1',
        timestamp_nanosec: '2',
      },
    },
    shards: [
      {
        receipt_execution_outcomes: [
          {
            execution_outcome: {
              outcome: {
                executor_id: 'global.near',
                logs: [],
                status: success ? { SuccessValue: '' } : { Failure: {} },
              },
            },
            receipt: {
              predecessor_id: 'global.near',
              receipt: { Action: { actions } },
              receipt_id: 'r1',
              receiver_id: 'global.near',
            },
          },
        ],
        shard_id: 0,
        state_changes: [],
      },
    ],
  }) as unknown as Message;

describe('wrap.near near_withdraw (block 99738773)', () => {
  it('records the balance write that has no nep141 event or ft_transfer', () => {
    const message = extractMessage(fixture('wrap-near-withdraw-99738773.json'));
    const result = buildBlock(message, ftState('wrap.near'));

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      affected_account_id: 'aiman32.near',
      block_height: 99738773,
      contract_account_id: 'wrap.near',
      index_in_chunk: 3,
      key_prefix: Buffer.from('61', 'hex'),
      shard_id: 3,
    });
  });

  it('records nothing when the contract is not classified FT', () => {
    const message = extractMessage(fixture('wrap-near-withdraw-99738773.json'));

    expect(buildBlock(message, createCodeState([])).rows).toEqual([]);
  });
});

describe('contract deleted with its balances (block 83331877)', () => {
  it('zeroes the balances deleted together with the contract code', () => {
    const contract = 'nfterc20contract.someothernewname.testnet';
    const state = ftState(contract);
    const result = buildBlock(
      extractMessage(fixture('nfterc20-deletion-83331877.json')),
      state,
    );

    expect(
      result.rows.map((row) => [
        row.affected_account_id,
        row.absolute_amount,
        row.key_prefix.toString('hex'),
      ]),
    ).toEqual([
      ['someothernewname.testnet', '0', '61'],
      ['nftcontract.someothernewname.testnet', '0', '61'],
    ]);
    expect(result.redeployed).toEqual(new Set([contract]));
    expect(state.contracts.has(contract)).toBe(false);
  });
});

describe('local code replaced by a global contract (block 224864015)', () => {
  it('keeps the account classified FT through the global account', () => {
    const contract = '4-fttest.fttst.testnet';
    const state = createCodeState([
      {
        block_height: 1,
        is_ft: true,
        kind: 'global_account',
        ref: null,
        subject: 'fttst.testnet',
      },
      {
        block_height: 1,
        is_ft: true,
        kind: 'contract',
        ref: null,
        subject: contract,
      },
    ]);
    const result = buildBlock(
      extractMessage(fixture('fttst-global-switch-224864015.json')),
      state,
    );

    expect(state.contracts.get(contract)).toEqual({
      isFt: true,
      ref: 'account:fttst.testnet',
    });
    expect(result.changes.deletes.size).toBe(0);
    expect(result.changes.upserts.get(`contract:${contract}`)).toMatchObject({
      is_ft: true,
      ref: 'account:fttst.testnet',
    });
    expect(result.redeployed).toEqual(new Set([contract]));
  });
});

describe('extractMessage code actions', () => {
  it('keeps global deploys and uses of a successful receipt', () => {
    const extracted = extractMessage(
      withActions([
        { DeployGlobalContract: { code: 'aGFzaA==' } },
        { DeployGlobalContractByAccountId: { code: 'aGFzaA==' } },
        { UseGlobalContract: { code_hash: 'hash1' } },
        { UseGlobalContractByAccountId: { account_id: 'g.near' } },
        { FunctionCall: { args: '', deposit: '0', gas: 1, method_name: 'x' } },
      ]),
    );

    expect(extracted.shards[0].receiptExecutionOutcomes).toEqual([
      {
        actions: [
          { type: 'deploy_global_account' },
          { hash: 'hash1', type: 'use_global' },
          { accountId: 'g.near', type: 'use_global_account' },
        ],
        receiptId: 'r1',
        receiverId: 'global.near',
      },
    ]);
  });

  it('ignores failed receipts', () => {
    const extracted = extractMessage(
      withActions([{ UseGlobalContract: { code_hash: 'h' } }], false),
    );

    expect(extracted.shards[0].receiptExecutionOutcomes).toEqual([]);
  });

  it('drops outcomes without code actions', () => {
    const extracted = extractMessage(
      withActions([
        { FunctionCall: { args: '', deposit: '0', gas: 1, method_name: 'x' } },
      ]),
    );

    expect(extracted.shards[0].receiptExecutionOutcomes).toEqual([]);
  });

  it('preserves the block hash chain fields', () => {
    const extracted = extractMessage(withActions([]));

    expect(extracted.block.header).toMatchObject({
      hash: 'h2',
      height: 2,
      prevHash: 'h1',
    });
  });
});
