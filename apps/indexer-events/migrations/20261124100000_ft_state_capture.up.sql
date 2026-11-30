ALTER TABLE ft_state_balances
ADD COLUMN key_prefix BYTEA NOT NULL DEFAULT '\x'::BYTEA;

ALTER TABLE ft_state_balances
ALTER COLUMN key_prefix
DROP DEFAULT;

CREATE TABLE ft_state_codes (
  kind TEXT NOT NULL,
  subject TEXT NOT NULL,
  ref TEXT,
  is_ft BOOLEAN NOT NULL,
  block_height BIGINT NOT NULL,
  PRIMARY KEY (kind, subject)
);

CREATE TABLE ft_state_layouts (
  contract TEXT PRIMARY KEY,
  key_prefix BYTEA,
  score NUMERIC NOT NULL,
  status TEXT NOT NULL,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fsl_status_chk CHECK (status IN ('ambiguous', 'decided')),
  CONSTRAINT fsl_decided_prefix_chk CHECK (
    status <> 'decided'
    OR key_prefix IS NOT NULL
  )
);

CREATE INDEX fsl_evaluate_idx ON ft_state_layouts (decided_at ASC);

DROP MATERIALIZED VIEW IF EXISTS account_ft_balances;

CREATE MATERIALIZED VIEW account_ft_balances
WITH
  (timescaledb.continuous) AS
SELECT
  TIME_BUCKET (86400000000000, block_timestamp) AS date, -- 1d in ns
  affected_account_id AS account,
  contract_account_id AS contract,
  key_prefix,
  LAST (
    absolute_amount,
    block_timestamp + shard_id * 1000000 + index_in_chunk
  ) AS absolute_amount,
  LAST (
    block_height,
    block_timestamp + shard_id * 1000000 + index_in_chunk
  ) AS block_height
FROM
  ft_state_balances
GROUP BY
  date,
  account,
  contract,
  key_prefix
ORDER BY
  date,
  account,
  contract,
  key_prefix
WITH
  NO DATA;

SELECT
  add_continuous_aggregate_policy (
    'account_ft_balances',
    start_offset => '259200000000000', -- 3d
    end_offset => BIGINT '3600000000000', -- 1h in ns
    schedule_interval => INTERVAL '1 hour',
    if_not_exists => true
  );

CREATE INDEX IF NOT EXISTS ca_afb_account_contract_idx ON account_ft_balances (account, contract, key_prefix, date DESC);
