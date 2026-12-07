## 🪙 Indexer FT State

Records fungible token balances directly from contract state changes into `ft_state_balances`.

A contract is treated as an FT when its deployed code exports `ft_transfer`, `ft_balance_of` and `ft_total_supply`. The indexer reads every deploy (`contract_code_update`, global contract uses) from genesis, so a contract is classified before its first write. No events, method names or logs are needed, which is why mints, burns, refunds and wrap-style deposits are captured.

Global contract code is not in the blocks (only its hash), so it is fetched once per code hash or global account over RPC (`view_global_contract_code`, `view_global_contract_code_by_account_id`, `finality: final`, no archival node needed) and cached in `ft_state_codes`. A global account is fetched again about 20 blocks after it redeploys, and once on every restart. `RPC_URL` is required (a normal, non-archival node is enough); the indexer does not start without it. The audit below also uses it.

For classified contracts every 16-byte write is stored with its `key_prefix` when the key is `prefix + u32 length + account id` (NEAR SDK shape, prefix up to 16 bytes) or a one byte prefix followed by the raw account id (for example `*.nearlytrade.near` uses `b` + name). The length prefixed shape is tried first. Side maps (staked, locked) are stored under their own prefix. Any account id of 2 to 64 characters from `a-z0-9._-` is accepted (named, NEAR implicit, ETH implicit `0x...`, deterministic `0s...`, universal `0u...`). A handful of non-standard contracts keep a static layout in `src/libs/layouts.ts`.

`index_in_chunk` is the ordinal of the write in the shard's state changes, so a block always produces the same rows. Rows, classification updates and the cursor are written in one transaction.

Each block must link to the previous one through `prev_hash`; a gap (for example a missing raw archive) crashes the indexer so it restarts from the stored cursor.

The `settings` cursor key is fixed at `ft_state` and stores `{ sync, timestamp, hash, version }`. The indexer refuses to start on a cursor without `version: 2` (written by an older indexer); run the resync below instead.

### Related services

- `aggregates` picks the balance-map prefix per contract (`ft_state_layouts`) by matching `ft_events` receipts against stored rows, and rolls balances of that prefix into `ft_state_holders`.
- The audit loop here checks every contract with a decided layout against the chain, at one recent block, and **never excludes a contract by itself** (see below).

### Tables

- `ft_state_balances`: one row per recorded write, with `key_prefix`.
- `ft_state_codes`: FT classification of contracts and global code (`kind` = `contract`, `global_hash`, `global_account`).
- `ft_state_layouts`: chosen prefix per contract (written by `aggregates`). `decided` rows are visible. `ambiguous` with a null prefix means no layout. `ambiguous` with a prefix means its holders are being rebuilt in batches: the holders job already keeps it current, but readers must not use it until it turns `decided`.
- `ft_state_verifications`, `ft_state_untracked`, `ft_state_holders`.

Rows are never deleted from `ft_state_balances` or `ft_state_holders` when a contract is untracked. Every reader must anti-join `ft_state_untracked` and filter by the chosen layout (`ft_state_layouts.status = 'decided'` and `key_prefix = ft_state_balances.key_prefix`), as `aggregates` and `indexer-tvl` do.

### Resync

1. Stop the indexer and `aggregates` (layout and holders jobs). `indexer-tvl` can keep running: its NEAR source is switched off in `src/services/tvl.ts`, and its EVM and Solana sources do not read ft-state tables.
2. Truncate in the events database (before migrating, so the new column is added to empty tables):

```sql
TRUNCATE ft_state_balances, ft_state_holders, ft_state_untracked, ft_state_verifications, ft_state_codes, ft_state_layouts;
DELETE FROM settings WHERE key IN ('ft_state', 'ft_state_holders');
```

3. Apply the migrations (`apps/indexer-events`).
4. Start the indexer, then `aggregates`. The indexer starts at genesis (mainnet 9,820,210, testnet 42,376,888) and needs `RPC_URL`.
5. When the indexer is at head and layouts are decided, materialize `account_ft_balances` for the full history (its policy only refreshes the last 3 days). Run in 30-day chunks, bounds in nanoseconds:

```sql
CALL refresh_continuous_aggregate('account_ft_balances', <from_ns>, <to_ns>);
```

6. Only when NEAR TVL is switched on again in `indexer-tvl` (`src/services/tvl.ts`): reset NEAR TVL balances and cursors before it runs (`tvl_tokens` rows and their CoinGecko ids are kept):

```sql
DELETE FROM tvl_balances_daily WHERE chain = 'near';
DELETE FROM settings WHERE key LIKE 'tvl_balances_%_near';
```

The indexer refuses to start on a cursor written by an older version, so skipping step 2 fails loudly.

### Audit and manual exclusion

While the indexer is at head and `aggregates` is caught up, the audit picks the block `B` of the newest `ft_state_balances` row at or before the holders cursor (seconds old, so a normal RPC node serves it). For one contract it compares, at block `B`:

- `ft_total_supply` with `SUM(ft_state_holders)`;
- `ft_balance_of` of a few accounts (`AUDIT_SAMPLES`, default 6) with their `ft_state_holders` amount. Half come from the contract's recent `ft_events` (so accounts missing from the state are found), the rest are the largest holder, a zero holder and random holders.

All values must be equal. A first difference sets status `inconclusive`; the same difference `VERIFY_RECHECK_HOURS` later sets `mismatch` and sends one Sentry warning (fingerprint `ft-state-audit-mismatch` + contract, with block, supplies and the failing accounts). Contracts whose `ft_total_supply` fails are `skipped`. A contract is re-audited after `VERIFY_COOLDOWN_DAYS`; `mismatch` rows that pass become `verified`.

Nothing is excluded automatically. After checking a Sentry event, exclude a contract by hand. Readers (API, `ft_list`, TVL) anti-join `ft_state_untracked`, so the exclusion applies at once; the audit skips excluded contracts, and `ft_state_holders` keeps updating, so deleting the row re-includes the contract with current data. A redeploy keeps `manual` rows:

```sql
INSERT INTO ft_state_untracked (contract, block_height, reason) VALUES ('token.near', 0, 'manual');
DELETE FROM ft_state_untracked WHERE contract = 'token.near' AND reason = 'manual';
```

Contracts with a dynamic or share-based supply (for example rebasing tokens) can show up as `mismatch` although the data is right; decide those case by case.

### Top untracked contracts by activity

```sql
SELECT u.contract, u.reason, COUNT(*) AS events
FROM ft_state_untracked u
  JOIN ft_events e ON e.contract_account_id = u.contract
WHERE e.block_timestamp > (EXTRACT(EPOCH FROM NOW()) - 7 * 86400) * 1e9
GROUP BY 1, 2
ORDER BY 3 DESC
LIMIT 50;
```

### Config

```
DATABASE_URL=
NETWORK=mainnet
RPC_URL=

# Optional
DATABASE_CA=
DATABASE_CERT=
DATABASE_KEY=
FASTNEAR_API_KEY=
NEARDATA_CONCURRENCY=auto
NEARDATA_URL=
SENTRY_DSN=

AUDIT_MAX_LAG_SECONDS=120
AUDIT_SAMPLES=6
VERIFY_COOLDOWN_DAYS=7
VERIFY_INTERVAL_MS=1000
VERIFY_MAX_ATTEMPTS=5
VERIFY_RECHECK_HOURS=1
```
