import { Buffer } from 'buffer';

import {
  ActionKind,
  ContractEventType,
  DexEventType,
  EventCause,
  ExecutionOutcomeStatus,
  ReceiptKind,
  StakingEventType,
  StateChangeCause,
  StateChangeDirection,
} from './enums.js';
import { JsonObject, JsonValue } from './types.js';

export interface TTables {
  access_keys: AccessKey;
  accounts: Account;
  action_receipt_actions: ActionReceiptAction;
  action_receipt_input_data: ActionReceiptInputData;
  action_receipt_output_data: ActionReceiptOutputData;
  balance_events: BalanceEvent;
  blocks: Block;
  chunks: Chunk;
  contract_code_events: ContractCodeEvent;
  daily_stats: DailyStats;
  deployed_contracts: DeployedContracts;
  dex_events: DexEvents;
  dex_pairs: DexPairs;
  errored_contracts: ErroredContracts;
  execution_outcome_receipts: ExecutionOutcomeReceipt;
  execution_outcomes: ExecutionOutcome;
  ft_contract_layouts: FTContractLayout;
  ft_events: FTEvent;
  ft_meta: FTMeta;
  ft_prices: PriceHistory;
  ft_prices_daily: PriceHistory;
  ft_state_balances: FTStateBalance;
  ft_state_codes: FTStateCode;
  ft_state_holders: FTStateHolder;
  ft_state_layouts: FTStateLayout;
  ft_state_untracked: FTStateUntracked;
  ft_state_verifications: FTStateVerification;
  mpc_derived_keys: MpcDerivedKey;
  multichain_signatures: MultichainSignature;
  multichain_transactions: MultichainTransaction;
  nft_events: NFTEvent;
  nft_meta: NFTMeta;
  nft_token_meta: NFTTokenMeta;
  receipts: Receipt;
  settings: Setting;
  staking_events: StakingEvent;
  stats: Stats;
  tps: TPS;
  transactions: Transaction;
  validator_config: ValidatorConfig;
  validator_data: ValidatorData;
  validator_epoch_data: ValidatorEpochRecord;
  validator_pool_metadata: ValidatorPoolMetadata;
}

export type AccessKey = {
  account_id: string;
  created_by_block_timestamp: string;
  created_by_receipt_id: null | string;
  deleted_by_block_timestamp: null | string;
  deleted_by_receipt_id: null | string;
  permission: JsonValue;
  permission_kind: string;
  public_key: string;
};

export type Account = {
  account_id: string;
  created_by_block_timestamp: string;
  created_by_receipt_id: null | string;
  deleted_by_block_timestamp: null | string;
  deleted_by_receipt_id: null | string;
};

export type ActionReceiptAction = {
  action_kind: ActionKind;
  args: JsonValue;
  index_in_action_receipt: number;
  index_in_chunk: number;
  nep518_rlp_hash: null | string;
  receipt_id: string;
  receipt_included_in_block_timestamp: string;
  receipt_predecessor_account_id: string;
  receipt_receiver_account_id: string;
  shard_id: number;
};

export type ActionReceiptInputData = {
  input_data_id: string;
  input_to_receipt_id: string;
};

export type ActionReceiptOutputData = {
  output_data_id: string;
  output_from_receipt_id: string;
  receiver_account_id: string;
};

export type BalanceEvent = {
  affected_account_id: string;
  block_height: number;
  block_timestamp: string;
  cause: StateChangeCause;
  direction: StateChangeDirection;
  index_in_chunk: number;
  involved_account_id: null | string;
  nonstaked_amount: string;
  receipt_id: null | string;
  shard_id: number;
  staked_amount: string;
  storage_usage: string;
  transaction_hash: null | string;
};

export type Block = {
  author_account_id: string;
  block_hash: string;
  block_height: number;
  block_timestamp: string;
  gas_price: string;
  prev_block_hash: string;
  total_supply: string;
};

export type Chunk = {
  author_account_id: string;
  chunk_hash: string;
  gas_limit: number;
  gas_used: number;
  included_in_block_hash: string;
  included_in_block_timestamp: string;
  shard_id: number;
};

export type ContractCodeEvent = {
  block_height: number;
  block_timestamp: string;
  code_base64: null | string;
  code_hash: null | string;
  contract_account_id: string;
  event_type: ContractEventType;
  global_account_id: null | string;
  global_code_hash: null | string;
  index_in_chunk: number;
  receipt_id: string;
  shard_id: number;
};

export type DailyStats = {
  active_accounts: null | string;
  active_contracts: null | string;
  blocks: null | string;
  circulating_supply: null | string;
  date: null | string;
  deleted_accounts: null | string;
  gas_fee: null | string;
  gas_used: null | string;
  market_cap: null | string;
  near_price: null | string;
  new_accounts: null | string;
  new_contracts: null | string;
  total_supply: null | string;
  txn_fee: null | string;
  txn_fee_usd: null | string;
  txn_volume: null | string;
  txn_volume_usd: null | string;
  txns: null | string;
  unique_contracts: null | string;
};

export type DeployedContracts = {
  block_hash: string;
  block_timestamp: string;
  code_sha256: string;
  contract: string;
  id: number;
  receipt_id: string;
};

export type DexEvents = {
  amount_usd: string;
  base_amount: string;
  event_index: string;
  maker: string;
  pair_id: string;
  price_token: string;
  price_usd: string;
  quote_amount: string;
  receipt_id: string;
  timestamp: string;
  type: DexEventType;
};

export type DexPairs = {
  base: string;
  contract: string;
  id?: string;
  pool: string;
  price_token: null | string;
  price_usd: null | string;
  quote: string;
  updated_at?: unknown;
};

export type ErroredContracts = {
  attempts: number;
  contract: string;
  id: number;
  token: null | string;
  type: string;
};

export type ExecutionOutcomeReceipt = {
  executed_receipt_id: string;
  index_in_execution_outcome: number;
  produced_receipt_id: string;
};

export type ExecutionOutcome = {
  executed_in_block_hash: string;
  executed_in_block_timestamp: string;
  executor_account_id: string;
  gas_burnt: number;
  index_in_chunk: number;
  logs: JsonValue;
  receipt_id: string;
  result: JsonValue;
  shard_id: number;
  status: ExecutionOutcomeStatus;
  tokens_burnt: string;
};

export type FTEvent = {
  affected_account_id: string;
  block_height: number;
  block_timestamp: string;
  cause: EventCause;
  contract_account_id: string;
  delta_amount: string;
  event_index: number;
  event_memo: null | string;
  event_type: number;
  involved_account_id: null | string;
  receipt_id: string;
  shard_id: number;
  standard: string;
};

export type FTMeta = {
  change_24?: null | string;
  circulating_supply?: null | string;
  coingecko_id?: null | string;
  coinmarketcap_id?: null | string;
  contract: string;
  created_at?: null | string;
  decimals?: null | number;
  description?: null | string;
  facebook?: null | string;
  fully_diluted_market_cap?: null | string;
  icon?: null | string;
  livecoinwatch_id?: null | string;
  market_cap?: null | string;
  name?: null | string;
  nep518_hex_address?: null | string;
  price?: null | string;
  price_btc?: null | string;
  price_eth?: null | string;
  reddit?: null | string;
  reference?: null | string;
  reference_hash?: null | string;
  refreshed_at?: null | string;
  searched_at?: null | string;
  spec?: null | string;
  symbol?: null | string;
  synced_at?: null | string;
  telegram?: null | string;
  total_supply?: null | string;
  twitter?: null | string;
  updated_at?: null | string;
  volume_24h?: null | string;
  website?: null | string;
};

export type PriceHistory = {
  coingecko_id: string;
  date: string;
  price: string;
  source: string;
};

export type FTStateBalance = {
  absolute_amount: string;
  affected_account_id: string;
  block_height: number;
  block_timestamp: string;
  contract_account_id: string;
  index_in_chunk: number;
  key_prefix: Buffer;
  receipt_id: null | string;
  shard_id: number;
};

export type FTStateCodeKind = 'contract' | 'global_account' | 'global_hash';

export type FTStateCode = {
  block_height: number;
  is_ft: boolean;
  kind: FTStateCodeKind;
  ref: null | string;
  subject: string;
};

export type FTStateLayoutStatus = 'ambiguous' | 'decided';

export type FTStateLayout = {
  contract: string;
  decided_at: string;
  key_prefix: Buffer | null;
  score: string;
  status: FTStateLayoutStatus;
};

export type FTContractLayoutStatus =
  | 'pending'
  | 'rejected'
  | 'unsupported'
  | 'verified';

export type FTKeyEncoding = 'borsh' | 'index';

export type FTValueEncoding = 'json' | 'u128le';

export type FTContractLayout = {
  account_offset: null | number;
  account_path: null | string;
  code_hash: null | string;
  contract: string;
  discovered_at_height: null | number;
  key_encoding: FTKeyEncoding | null;
  key_prefix: Buffer | null;
  note: null | string;
  observations: number;
  probed_at: null | number;
  status: FTContractLayoutStatus;
  value_encoding: FTValueEncoding | null;
  value_offset: null | number;
  value_path: null | string;
  verified_at_height: null | number;
};

export type FTStateUntracked = {
  block_height: number;
  contract: string;
  reason: string;
};

export type FTStateHolder = {
  account: string;
  amount: string;
  block_height: number;
  contract: string;
};

export type FTStateVerificationStatus =
  | 'absent'
  | 'inconclusive'
  | 'mismatch'
  | 'pending'
  | 'skipped'
  | 'verified';

export type FTStateVerification = {
  attempts: number;
  block_height: number;
  checked_at: null | string;
  checks: number;
  contract: string;
  matched: number;
  mismatched: number;
  samples: number;
  status: FTStateVerificationStatus;
};

export type IntentsMeta = {
  contract: string;
  token: null | string;
  type: string;
};

export type MTEvent = {
  affected_account_id: string;
  authorized_account_id: null | string;
  block_height: number;
  block_timestamp: string;
  cause: EventCause;
  contract_account_id: string;
  delta_amount: string;
  event_index: number;
  event_memo: null | string;
  involved_account_id: null | string;
  receipt_id: string;
  shard_id: number;
  standard: string;
  token_id: string;
};

export type MTMeta = {
  contract: string;
  modified_at?: null | string;
  name?: null | string;
  spec?: null | string;
};

export type MTBaseMeta = {
  base_uri?: null | string;
  contract: string;
  copies?: null | string;
  decimals?: null | number;
  icon?: null | string;
  modified_at?: null | string;
  name?: null | string;
  reference?: null | string;
  reference_hash?: null | string;
  symbol?: null | string;
  token: string;
};

export type MTTokenMeta = {
  contract: string;
  copies?: null | string;
  description?: null | string;
  expires_at?: null | string;
  extra?: JsonValue | null;
  issued_at?: null | string;
  media?: null | string;
  media_hash?: null | string;
  modified_at?: null | string;
  reference?: null | string;
  reference_hash?: null | string;
  starts_at?: null | string;
  title?: null | string;
  token: string;
  updated_at?: null | string;
};

export type MpcDerivedKey = {
  account_id: string;
  block_timestamp: string;
  domain_id: number;
  path: string;
  public_key: string;
};

export type MultichainSignature = {
  account_id: string;
  block_timestamp: string;
  event_index: number;
  path: null | string;
  public_key: string;
  r: Buffer | null;
  receipt_id: string;
  s: Buffer | null;
  scheme: null | string;
  signature: Buffer | null;
  success_receipt_id: string;
  v: null | number;
};

export type MultichainTransaction = {
  address: string;
  chain: string;
  r: Buffer | null;
  s: Buffer | null;
  signature: Buffer | null;
  timestamp: string;
  transaction: string;
  v: null | number;
};

export type NFTEvent = {
  affected_account_id: string;
  authorized_account_id: null | string;
  block_height: number;
  block_timestamp: string;
  cause: EventCause;
  contract_account_id: string;
  delta_amount: number;
  event_index: number;
  event_memo: null | string;
  involved_account_id: null | string;
  receipt_id: string;
  shard_id: number;
  standard: string;
  token_id: string;
};

export type NFTMeta = {
  base_uri?: null | string;
  contract: string;
  created_at?: null | string;
  description?: null | string;
  facebook?: null | string;
  icon?: null | string;
  name?: null | string;
  reddit?: null | string;
  reference?: null | string;
  reference_hash?: null | string;
  spec?: null | string;
  symbol?: null | string;
  telegram?: null | string;
  twitter?: null | string;
  updated_at?: null | string;
  website?: null | string;
};

export type NFTTokenMeta = {
  contract: string;
  copies?: null | number;
  description?: null | string;
  expires_at?: null | string;
  extra?: null | string;
  issued_at?: null | string;
  media?: null | string;
  media_hash?: null | string;
  reference?: null | string;
  reference_hash?: null | string;
  starts_at?: null | string;
  title?: null | string;
  token: string;
  updated_at?: null | string;
};

export type Receipt = {
  included_in_block_hash: string;
  included_in_block_timestamp: string;
  included_in_chunk_hash: string;
  index_in_chunk: number;
  originated_from_transaction_hash: string;
  predecessor_account_id: string;
  public_key: null | string;
  receipt_id: string;
  receipt_kind: ReceiptKind;
  receiver_account_id: string;
  refund_to_account_id: null | string;
  shard_id: number;
};

export type Setting = {
  key: string;
  value: JsonObject;
};

export type StakingEvent = {
  absolute_shares: null | string;
  absolute_unstaked_amount: null | string;
  account: null | string;
  amount: null | string;
  block_height: number;
  block_timestamp: string;
  contract: string;
  contract_shares: null | string;
  contract_staked: null | string;
  delta_shares: null | string;
  epoch_id: string;
  index_in_chunk: number;
  receipt_id: string;
  shard_id: number;
  type: StakingEventType;
};

export type Stats = {
  avg_block_time: null | string;
  change_24: null | string;
  circulating_supply: null | string;
  gas_price: null | string;
  high_24h: null | string;
  high_all: null | string;
  id: number;
  low_24h: null | string;
  low_all: null | string;
  market_cap: null | string;
  near_btc_price: null | string;
  near_price: null | string;
  nodes_online: null | number;
  total_supply: null | string;
  total_txns: null | string;
  volume: null | string;
};

export type TPS = {
  date: string;
  shards: JsonValue;
  txns: number;
};

export type Transaction = {
  block_timestamp: string;
  converted_into_receipt_id: string;
  included_in_block_hash: string;
  included_in_chunk_hash: string;
  index_in_chunk: number;
  receipt_conversion_gas_burnt: number;
  receipt_conversion_tokens_burnt: string;
  receiver_account_id: string;
  shard_id: number;
  signer_account_id: string;
  transaction_hash: string;
};

export type ValidatorData = {
  current_validators: JsonObject;
  epoch_start_block: JsonObject;
  epoch_stats_check: JsonObject;
  genesis_config: JsonObject;
  latest_block: JsonObject;
  mapped_validators: JsonObject;
  pool_ids: JsonObject;
  protocol_config: JsonObject;
  stake_proposals: JsonObject;
  staking_pool_infos: JsonObject;
  staking_pool_metadata: JsonObject;
  validator_lists: JsonObject;
  validator_telemetry: JsonObject;
  validators_promise: JsonObject;
};

export type ValidatorConfig = {
  epoch_seat_price: null | string;
  epoch_start_height: null | number;
  epoch_start_timestamp: null | number;
  epoch_start_total_supply: null | string;
  genesis_account_count: null | string;
  genesis_height: null | number;
  genesis_min_stake_ratio: null | number[];
  genesis_protocol_version: null | number;
  genesis_timestamp: null | number;
  genesis_total_supply: null | string;
  id: number;
  last_epoch_apy: null | string;
  latest_block_height: null | number;
  latest_block_timestamp: null | number;
  network_holder_index: null | number;
  next_epoch_seat_price: null | string;
  protocol_epoch_length: null | number;
  protocol_max_inflation_rate: null | number[];
  protocol_max_seats: null | number;
  protocol_min_stake_ratio: null | number[];
  protocol_treasury_fraction: null | number[];
  protocol_version: null | number;
  total_stake: null | string;
  updated_at: Date | string;
};

export type ValidatorEpochRecord = {
  account_id: string;
  accumulated_stake_percent: null | string;
  after_next_epoch_stake: null | string;
  contract_stake: null | string;
  cumulative_stake_percent: null | string;
  current_epoch_blocks_expected: null | number;
  current_epoch_blocks_produced: null | number;
  current_epoch_chunks_expected: null | number;
  current_epoch_chunks_produced: null | number;
  current_epoch_stake: null | string;
  delegators_count: null | number;
  fee_denominator: null | number;
  fee_numerator: null | number;
  is_network_holder_warning: boolean | null;
  next_epoch_stake: null | string;
  own_stake_percent: null | string;
  public_key: null | string;
  stake_change_symbol: null | string;
  stake_change_value: null | string;
  staking_status: null | string;
  updated_at: Date | string;
};

export type ValidatorPoolMetadata = {
  account_id: string;
  city: null | string;
  country: null | string;
  country_code: null | string;
  description: null | string;
  discord: null | string;
  email: null | string;
  github: null | string;
  logo: null | string;
  name: null | string;
  telegram: null | string;
  twitter: null | string;
  updated_at: Date | string;
  url: null | string;
};

export type Campaign = {
  api_subscription_id: number;
  desktop_image_center: null | string;
  desktop_image_right: null | string;
  icon: null | string;
  id: number;
  is_active: boolean;
  is_approved: boolean;
  link_name: null | string;
  mobile_image: null | string;
  site_name: null | string;
  text: null | string;
  title: string;
  url: null | string;
};
