import { Knex } from 'nb-knex';
import {
  BlockHeader,
  IndexerTransactionWithOutcome,
  Message,
} from 'nb-neardata';
import { Transaction } from 'nb-types';
import { retry } from 'nb-utils';

import config from '#config';
import { txnHistogram } from '#libs/prom';

const batchSize = config.insertLimit;

export const storeTransactions = async (knex: Knex, message: Message) => {
  const start = performance.now();
  const transactions: Transaction[] = [];

  for (const shard of message.shards) {
    if (shard.chunk) {
      const txnsCount = shard.chunk.transactions.length;

      for (let index = 0; index < txnsCount; index++) {
        const txn = shard.chunk.transactions[index];

        transactions.push(
          getTransactionData(
            txn,
            shard.shardId,
            shard.chunk.header.chunkHash,
            message.block.header,
            index,
          ),
        );
      }
    }
  }

  if (transactions.length) {
    const promises = [];

    for (let i = 0; i < transactions.length; i += batchSize) {
      const batch = transactions.slice(i, i + batchSize);

      promises.push(
        retry(async () => {
          await knex('transactions')
            .insert(batch)
            .onConflict(['transaction_hash', 'block_timestamp'])
            .ignore();
        }),
      );
    }

    await Promise.all(promises);
  }

  txnHistogram.observe(performance.now() - start);
};

const getTransactionData = (
  txn: IndexerTransactionWithOutcome,
  shardId: number,
  chunkHash: string,
  blockHeader: BlockHeader,
  indexInChunk: number,
): Transaction => {
  const outcome = txn.outcome.executionOutcome.outcome;
  const base = {
    block_timestamp: blockHeader.timestampNanosec,
    included_in_block_hash: blockHeader.hash,
    included_in_chunk_hash: chunkHash,
    index_in_chunk: indexInChunk,
    receipt_conversion_gas_burnt: outcome.gasBurnt,
    receipt_conversion_tokens_burnt: outcome.tokensBurnt,
    shard_id: shardId,
  };
  const transaction = txn.transaction;

  switch (transaction.kind) {
    case undefined:
    case 'signed':
      return {
        ...base,
        converted_into_receipt_id: outcome.receiptIds[0],
        receiver_account_id: transaction.receiverId,
        signer_account_id: transaction.signerId,
        transaction_hash: transaction.hash,
      };
    case 'external_call':
      return {
        ...base,
        converted_into_receipt_id: transaction.transactionId,
        receipt_conversion_gas_burnt: 0,
        receipt_conversion_tokens_burnt: '0',
        receiver_account_id: transaction.contractId,
        signer_account_id: transaction.contractId,
        transaction_hash: transaction.transactionId,
      };
    default:
      throw new Error(
        `Unknown transaction kind ${
          (transaction as { kind: unknown }).kind
        } at block ${blockHeader.height}`,
      );
  }
};
