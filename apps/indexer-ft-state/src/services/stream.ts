import { logger } from 'nb-logger';
import { fetchFinal, Message, streamBlock } from 'nb-neardata';
import { streamBlock as streamRawBlock } from 'nb-neardata-raw';

import config from '#config';
import { assertCursorVersion, checkContinuity, Cursor } from '#libs/continuity';
import { db } from '#libs/knex';
import metrics, { capture } from '#libs/prom';
import sentry from '#libs/sentry';
import { resolveGlobals } from '#services/code';
import { extractMessage } from '#services/extract';
import { persist } from '#services/persist';
import { buildBlock } from '#services/state';
import { CodeState, FTMessage, GlobalFetcher } from '#types/types';

const indexerKey = config.indexerKey;

const cursor: Cursor = { hash: null, height: null };

export const syncData = async (state: CodeState, fetcher: GlobalFetcher) => {
  const settings = await db('settings').where({ key: indexerKey }).first();
  const stored = settings?.value as
    | { hash?: string; sync?: number | string }
    | undefined;

  assertCursorVersion(stored);

  const latestBlock = stored?.sync;

  let block = latestBlock ? +latestBlock + 1 : config.startBlockHeight;

  if (latestBlock) {
    cursor.height = +latestBlock;
    cursor.hash = stored?.hash ?? null;
  }

  for (;;) {
    const head = (await fetchFinal(config.network, config.neardataUrl)).block
      .header.height;
    const end = head - config.rawLag;

    if (end - block <= config.rawThreshold) break;

    const windowEnd = Math.min(end, block + config.rawBatchSize);

    logger.info(
      `backfilling from block: ${block} to block: ${windowEnd} (raw archives)`,
    );

    const raw = streamRawBlock({
      apiKey: config.fastnearApiKey,
      bufferMultiplier: config.rawBufferMultiplier,
      concurrency: config.rawConcurrency,
      end: windowEnd,
      network: config.network,
      project: (message) => extractMessage(message as Message),
      start: block,
    });

    for await (const item of raw) {
      const message = item as FTMessage;
      const height = message.block.header.height;

      if (height < block) continue;

      await onMessage(message, state, fetcher, 'raw');
      block = height + 1;

      if (height >= windowEnd) break;
    }
  }

  logger.info(
    `syncing from block: ${block} (${config.neardataUrl ?? 'neardata'})`,
  );

  const stream = streamBlock({
    concurrency: config.neardataConcurrency,
    network: config.network,
    start: block,
    url: config.neardataUrl,
  });

  for await (const message of stream) {
    await onMessage(extractMessage(message), state, fetcher, 'live');
  }
};

export const onMessage = async (
  message: FTMessage,
  state: CodeState,
  fetcher: GlobalFetcher,
  source: 'live' | 'raw',
) => {
  try {
    const start = performance.now();
    const header = message.block.header;

    logger.info(`syncing block: ${header.height} (${source})`);

    checkContinuity(header, cursor);

    const resolved = await resolveGlobals(state, message, fetcher);
    const result = buildBlock(message, state, resolved);

    await persist(db, message, result);

    cursor.hash = header.hash;
    cursor.height = header.height;

    capture.candidateRowsTotal.inc(result.rows.length);
    capture.classifiedContracts.set(state.contracts.size);
    metrics.sync.blockHeight.set(header.height);
    metrics.sync.lastBlockTimestamp.set(Number(header.timestampNanosec) / 1e9);
    metrics.perf.blocksProcessedTotal.inc();
    metrics.perf.blockProcessingSeconds.observe(
      (performance.now() - start) / 1000,
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pool = (db as any).client.pool;
    metrics.infra.dbPoolActive.set(pool.numUsed());
    metrics.infra.dbPoolIdle.set(pool.numFree());
    metrics.infra.dbPoolWaiting.set(pool.numPendingAcquires());
  } catch (error) {
    metrics.errors.errorsTotal.inc({ type: 'processing' });
    logger.error(`aborting... block ${message.block.header.height} `);
    logger.error(error);
    sentry.captureException(error);
    await sentry.close(2000);
    process.exit(1);
  }
};
