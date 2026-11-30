import { cleanEnv, num, str, url } from 'envalid';

import { Network } from 'nb-types';

import { Config } from '#types/types';

const env = cleanEnv(process.env, {
  AUDIT_MAX_LAG_SECONDS: num({ default: 120 }),
  AUDIT_SAMPLES: num({ default: 6 }),
  DATABASE_CA: str({ default: '' }),
  DATABASE_CERT: str({ default: '' }),
  DATABASE_KEY: str({ default: '' }),
  DATABASE_URL: str(),
  FASTNEAR_API_KEY: str({ default: undefined }),
  NEARDATA_CONCURRENCY: str({ default: 'auto' }),
  NEARDATA_URL: str({ default: undefined }),
  NETWORK: str({
    choices: [Network.MAINNET, Network.TESTNET],
  }),
  RAW_BATCH_SIZE: num({ default: 500_000 }),
  RAW_BUFFER_MULTIPLIER: num({ default: 1 }),
  RAW_CONCURRENCY: num({ default: 5 }),
  RPC_URL: url(),
  SENTRY_DSN: str({ default: '' }),
  VERIFY_COOLDOWN_DAYS: num({ default: 7 }),
  VERIFY_INTERVAL_MS: num({ default: 1_000 }),
  VERIFY_MAX_ATTEMPTS: num({ default: 5 }),
  VERIFY_RECHECK_HOURS: num({ default: 1 }),
});

const INDEXER_KEY = 'ft_state';

const startBlockHeight =
  env.NETWORK === Network.MAINNET ? 9_820_210 : 42_376_888;

const config: Config = {
  auditMaxLagSeconds: env.AUDIT_MAX_LAG_SECONDS,
  auditSamples: env.AUDIT_SAMPLES,
  dbCa: env.DATABASE_CA,
  dbCert: env.DATABASE_CERT,
  dbKey: env.DATABASE_KEY,
  dbUrl: env.DATABASE_URL,
  fastnearApiKey: env.FASTNEAR_API_KEY,
  indexerKey: INDEXER_KEY,
  insertLimit: 2500,
  neardataConcurrency:
    env.NEARDATA_CONCURRENCY === 'auto'
      ? 'auto'
      : Number(env.NEARDATA_CONCURRENCY),
  neardataUrl: env.NEARDATA_URL,
  network: env.NETWORK,
  rawBatchSize: env.RAW_BATCH_SIZE,
  rawBufferMultiplier: env.RAW_BUFFER_MULTIPLIER,
  rawConcurrency: env.RAW_CONCURRENCY,
  rawLag: 2_000,
  rawThreshold: 5_000,
  rpcUrl: env.RPC_URL,
  sentryDsn: env.SENTRY_DSN,
  startBlockHeight,
  verifyCooldownDays: env.VERIFY_COOLDOWN_DAYS,
  verifyIntervalMs: env.VERIFY_INTERVAL_MS,
  verifyMaxAttempts: env.VERIFY_MAX_ATTEMPTS,
  verifyRecheckHours: env.VERIFY_RECHECK_HOURS,
};

export default config;
