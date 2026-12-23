import { BlockHeader } from 'nb-neardata';
import {
  FTKeyEncoding,
  FTStateBalance,
  FTStateCodeKind,
  FTStateVerificationStatus,
  FTValueEncoding,
  Network,
  StateChangeValueView,
} from 'nb-types';

export type Config = {
  auditMaxLagSeconds: number;
  auditSamples: number;
  dbCa: string;
  dbCert: string;
  dbKey: string;
  dbUrl: string;
  fastnearApiKey?: string;
  indexerKey: string;
  insertLimit: number;
  neardataConcurrency: 'auto' | number;
  neardataUrl?: string;
  network: Network;
  rawBatchSize: number;
  rawBufferMultiplier: number;
  rawConcurrency: number;
  rawLag: number;
  rawThreshold: number;
  rpcUrl: string;
  sentryDsn?: string;
  startBlockHeight: number;
  verifyCooldownDays: number;
  verifyIntervalMs: number;
  verifyMaxAttempts: number;
  verifyRecheckHours: number;
};

export type StateChange<TChange> = {
  cause: StateChangeCause;
  change: TChange;
  index: number;
  type: StateChangeValueView;
};

export type StateChangeCause = {
  receiptHash?: string;
  transactionId?: string;
  txHash?: string;
  type: string;
};

export type DataUpdate = {
  accountId: string;
  keyBase64: string;
  valueBase64: string;
};

export type DataDeletion = {
  accountId: string;
  keyBase64: string;
};

export type ContractCodeUpdate = {
  accountId: string;
  codeBase64: string;
};

export type ContractCodeDeletion = {
  accountId: string;
};

export type CodeAction =
  | { accountId: string; type: 'use_global_account' }
  | { hash: string; type: 'use_global' }
  | { type: 'deploy_global_account' };

export type FTOutcome = {
  actions: CodeAction[];
  receiptId: string;
  receiverId: string;
};

export type FTShard = {
  receiptExecutionOutcomes: FTOutcome[];
  shardId: number;
  stateChanges: StateChange<unknown>[];
};

export type FTMessage = {
  block: {
    header: Pick<
      BlockHeader,
      'hash' | 'height' | 'prevHash' | 'timestampNanosec'
    >;
  };
  shards: FTShard[];
};

export type Layout = {
  accountOffset: null | number;
  accountPath: null | string;
  keyEncoding: FTKeyEncoding;
  keyPrefix: Buffer;
  valueEncoding: FTValueEncoding;
  valueOffset: null | number;
  valuePath: null | string;
};

export type AuditRpc = {
  balanceOf: (
    contract: string,
    account: string,
    blockHeight: number,
  ) => Promise<bigint>;
  probe: () => Promise<void>;
  totalSupply: (contract: string, blockHeight: number) => Promise<bigint>;
};

export type StorageWrite = {
  causeReceiptHash?: string;
  key: Buffer;
  value: Buffer | null;
};

export type Resolved = { account: string; amount: bigint; prefix: Buffer };

export type AccountKey = { account: string; prefix: Buffer };

export type Raw<T> = {
  rows: T[];
};

export type VerifyStatus = FTStateVerificationStatus;

export type VerificationRow = {
  attempts: number;
  block_height: number;
  checked_at: null | string;
  contract: string;
  status: VerifyStatus;
};

export type CodeRef = { isFt: boolean; ref: null | string };

export type CodeState = {
  contracts: Map<string, CodeRef>;
  globals: Map<string, boolean>;
  stale: Map<string, number>;
};

export type ResolvedGlobals = Map<string, boolean>;

export type GlobalFetcher = {
  byAccount: (accountId: string) => Promise<string>;
  byHash: (hash: string) => Promise<string>;
};

export type CodeRow = {
  block_height: number;
  is_ft: boolean;
  kind: FTStateCodeKind;
  ref: null | string;
  subject: string;
};

export type CodeChanges = {
  deletes: Map<string, { kind: FTStateCodeKind; subject: string }>;
  upserts: Map<string, CodeRow>;
};

export type BlockResult = {
  changes: CodeChanges;
  contracts: Set<string>;
  redeployed: Set<string>;
  rows: FTStateBalance[];
};
