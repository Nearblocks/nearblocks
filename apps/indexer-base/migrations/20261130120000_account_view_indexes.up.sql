CREATE INDEX IF NOT EXISTS a_eth_account_idx ON public.accounts (account_id)
WHERE
  account_id ~ '^0x[0-9a-fA-F]{40}$';

CREATE INDEX IF NOT EXISTS a_staking_pool_idx ON public.accounts (account_id)
WHERE
  account_id LIKE ANY (
    ARRAY[
      '%.poolv1.near',
      '%.pool.near',
      '%.pool.%.m0',
      '%.factory01.littlefarm.testnet',
      '%.factory.colorpalette.testnet'
    ]
  );

DROP MATERIALIZED VIEW IF EXISTS staking_pools;

CREATE MATERIALIZED VIEW staking_pools AS
SELECT
  account_id
FROM
  public.accounts
WHERE
  account_id LIKE ANY (
    ARRAY[
      '%.poolv1.near',
      '%.pool.near',
      '%.pool.%.m0',
      '%.factory01.littlefarm.testnet',
      '%.factory.colorpalette.testnet'
    ]
  );

CREATE UNIQUE INDEX ON staking_pools (account_id);

DROP MATERIALIZED VIEW IF EXISTS eth_accounts;

CREATE MATERIALIZED VIEW eth_accounts AS
SELECT DISTINCT
  account_id
FROM
  public.accounts
WHERE
  account_id ~ '^0x[0-9a-fA-F]{40}$'
ORDER BY
  account_id;

CREATE UNIQUE INDEX ON eth_accounts (account_id);
