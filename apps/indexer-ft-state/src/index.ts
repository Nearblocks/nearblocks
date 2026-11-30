import { logger } from 'nb-logger';

import config from '#config';
import { db } from '#libs/knex';
import { server } from '#libs/prom';
import { createAuditRpc, createGlobalFetcher } from '#libs/rpc';
import sentry from '#libs/sentry';
import { syncAudit } from '#services/audit';
import { loadCodeState } from '#services/code';
import { syncData } from '#services/stream';

(async () => {
  try {
    logger.info({ network: config.network }, 'initializing indexer...');

    const state = await loadCodeState(db);

    logger.info(`loaded ${state.contracts.size} classified contracts`);

    const auditRpc = createAuditRpc(config.rpcUrl);

    await auditRpc.probe();

    syncAudit(db, auditRpc).catch((error) => {
      logger.error(error, 'ft state audit: auditor crashed');
      sentry.captureException(error);
    });

    await syncData(state, createGlobalFetcher(config.rpcUrl));
  } catch (error) {
    logger.error('aborting...');
    logger.error(error);
    sentry.captureException(error);
    await Promise.all([server.close(), db.destroy(), sentry.close(1_000)]);
    process.exit(1);
  }
})();

const onSignal = async (signal: number | string) => {
  try {
    await Promise.all([server.close(), db.destroy(), sentry.close(1_000)]);
  } catch (error) {
    logger.error(error);
  }

  process.kill(process.pid, signal);
};

process.once('SIGINT', onSignal);
process.once('SIGTERM', onSignal);
