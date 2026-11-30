import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { PostgreSqlContainer } from '@testcontainers/postgresql';

import { createKnex, Knex } from 'nb-knex';

const verificationsPath = fileURLToPath(
  new URL(
    '../../../indexer-events/migrations/20260903120000_ft_state_verifications.up.sql',
    import.meta.url,
  ),
);

const schema = `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value JSONB NOT NULL);

  CREATE TABLE ft_state_balances (
    block_timestamp BIGINT NOT NULL,
    block_height BIGINT NOT NULL
  );

  CREATE TABLE ft_events (
    block_timestamp BIGINT NOT NULL,
    contract_account_id TEXT NOT NULL,
    affected_account_id TEXT NOT NULL
  );

  CREATE TABLE ft_state_holders (
    contract TEXT NOT NULL,
    account TEXT NOT NULL,
    amount NUMERIC(40) NOT NULL,
    block_height BIGINT NOT NULL,
    PRIMARY KEY (contract, account)
  );

  CREATE TABLE ft_state_layouts (
    contract TEXT PRIMARY KEY,
    key_prefix BYTEA,
    score NUMERIC NOT NULL,
    status TEXT NOT NULL,
    decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE ft_state_untracked (
    contract TEXT PRIMARY KEY,
    reason TEXT NOT NULL,
    block_height BIGINT NOT NULL
  );
`;

export const startTestDb = async () => {
  const container = await new PostgreSqlContainer('postgres:17-alpine').start();
  const db: Knex = createKnex({
    client: 'pg',
    connection: container.getConnectionUri(),
    pool: { max: 5, min: 0 },
  });

  await db.raw(schema);
  await db.raw(readFileSync(verificationsPath, 'utf-8'));

  return { container, db };
};
