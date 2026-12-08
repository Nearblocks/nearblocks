export type Message = {
  block: Block;
  shards: Shard[];
};

export type Block = {
  author: string;
  chunks: ChunkHeader[];
  header: BlockHeader;
};

export type ChunkHeader = {
  balanceBurnt: string;
  chunkHash: string;
  congestionInfo: CongestionInfo;
  encodedLength: number;
  encodedMerkleRoot: string;
  gasLimit: number;
  gasUsed: number;
  heightCreated: number;
  heightIncluded: number;
  outcomeRoot: string;
  outgoingReceiptsRoot: string;
  prevBlockHash: string;
  prevStateRoot: string;
  rentPaid: string;
  shardId: number;
  signature: string;
  txRoot: string;
  validatorProposals: ValidatorProposal[];
  validatorReward: string;
};

export type CongestionInfo = {
  allowedShard: number;
  bufferedReceiptsGas: string;
  delayedReceiptsGas: string;
  receiptBytes: number;
};

export type ValidatorProposal = {
  accountId: string;
  publicKey: string;
  stake: string;
  validatorStakeStructVersion: string;
};

export type BlockHeader = {
  approvals: (null | string)[];
  blockBodyHash: string;
  blockMerkleRoot: string;
  blockOrdinal: number;
  challengesResult: ChallengeResult[];
  challengesRoot: string;
  chunkHeadersRoot: string;
  chunkMask: boolean[];
  chunkReceiptsRoot: string;
  chunksIncluded: number;
  chunkTxRoot: string;
  epochId: string;
  epochSyncDataHash: null | string;
  gasPrice: string;
  hash: string;
  height: number;
  lastDsFinalBlock: string;
  lastFinalBlock: string;
  latestProtocolVersion: number;
  nextBpHash: string;
  nextEpochId: string;
  outcomeRoot: string;
  prevHash: string;
  prevHeight: number;
  prevStateRoot: string;
  randomValue: string;
  rentPaid: string;
  signature: string;
  timestamp: number;
  timestampNanosec: string;
  totalSupply: string;
  validatorProposals: [];
  validatorReward: string;
};

export type ChallengeResult = {
  accountId: string;
  isDoubleSign: boolean;
};

export type Shard = {
  chunk?: Chunk;
  receiptExecutionOutcomes: ExecutionOutcomeWithReceipt[];
  shardId: number;
  stateChanges: StateChange[];
};

export type Chunk = {
  author: string;
  header: ChunkHeader;
  localReceipts: Receipt[];
  receipts: Receipt[];
  transactions: IndexerTransactionWithOutcome[];
};

export type Receipt = {
  predecessorId: string;
  receipt: ReceiptEnum;
  receiptId: string;
  receiverId: string;
};

export type ReceiptEnum =
  | ActionReceipt
  | DataReceipt
  | GlobalContractDistributionReceipt;

export type ActionReceipt = {
  Action: {
    actions: Action[];
    authorizationContext?: AuthorizationContext;
    creationProtocolVersion?: number;
    gasPrice: string;
    inputDataIds: string[];
    outputDataReceivers: DataReceiver[];
    refundTo?: string;
    signerId: string;
    signerPublicKey?: string;
  };
};

export type AuthorizationContext =
  | 'ExternalContractCall'
  | { AccessKey: string };

export type DataReceipt = {
  Data: {
    data: string;
    dataId: string;
  };
};

export type GlobalContractDistributionReceipt = {
  GlobalContractDistribution: {
    alreadyDeliveredShards: number[];
    code: string;
    id: {
      AccountId: string;
    };
    targetShard: number;
  };
};

export type Action =
  | 'CreateAccount'
  | AddKeyAction
  | DelegateAction
  | DelegateV2Action
  | DeleteAccountAction
  | DeleteKeyAction
  | DeployContractAction
  | DeployGlobalContractAction
  | DeployGlobalContractByAccountIdAction
  | DeterministicStateInitAction
  | FunctionCallAction
  | StakeAction
  | TransferAction
  | TransferToGasKeyAction
  | UniversalStateInitAction
  | UseGlobalContractAction
  | UseGlobalContractByAccountIdAction
  | WithdrawFromGasKeyAction;

export type NonDelegateAction =
  | 'CreateAccount'
  | AddKeyAction
  | DeleteAccountAction
  | DeleteKeyAction
  | DeployContractAction
  | DeployGlobalContractAction
  | DeployGlobalContractByAccountIdAction
  | DeterministicStateInitAction
  | FunctionCallAction
  | StakeAction
  | TransferAction
  | TransferToGasKeyAction
  | UniversalStateInitAction
  | UseGlobalContractAction
  | UseGlobalContractByAccountIdAction
  | WithdrawFromGasKeyAction;

export type AddKeyAction = {
  AddKey: {
    accessKey: AccessKey;
    publicKey: string;
  };
};

export type DelegateAction = {
  Delegate: {
    delegateAction: {
      actions: NonDelegateAction[];
      maxBlockHeight: number;
      nonce: number;
      publicKey: string;
      receiverId: string;
      senderId: string;
    };
    signature: string;
  };
};

export type DelegateNonce = Record<
  string,
  { nonce: number; nonceIndex?: number }
>;

export type DelegateV2Action = {
  DelegateV2: {
    delegateAction: {
      V2: {
        actions: NonDelegateAction[];
        maxBlockHeight: number;
        nonce: DelegateNonce;
        publicKey: string;
        receiverId: string;
        senderId: string;
      };
    };
    signature: string;
  };
};

export type DeleteAccountAction = {
  DeleteAccount: {
    beneficiaryId: string;
  };
};

export type DeleteKeyAction = {
  DeleteKey: {
    publicKey: string;
  };
};

export type DeployContractAction = {
  DeployContract: {
    code: string;
  };
};

export type DeployGlobalContractAction = {
  DeployGlobalContract: {
    code: string;
  };
};

export type DeployGlobalContractByAccountIdAction = {
  DeployGlobalContractByAccountId: {
    code: string;
  };
};

export type DeterministicStateInitAction = {
  DeterministicStateInit: {
    code: { accountId: string } | { hash: string } | string;
    data: Record<string, string>;
    deposit: string;
  };
};

export type FunctionCallAction = {
  FunctionCall: {
    args: string;
    deposit: string;
    gas: number;
    methodName: string;
  };
};

export type StakeAction = {
  Stake: {
    publicKey: string;
    stake: number;
  };
};

export type TransferAction = {
  Transfer: {
    deposit: string;
  };
};

export type UseGlobalContractAction = {
  UseGlobalContract: {
    codeHash: string;
  };
};

export type UseGlobalContractByAccountIdAction = {
  UseGlobalContractByAccountId: {
    accountId: string;
  };
};

export type UniversalStateInitAction = {
  UniversalStateInit: {
    deposit: string;
    stateInit: string;
  };
};

export type TransferToGasKeyAction = {
  TransferToGasKey: {
    deposit: string;
    publicKey: string;
  };
};

export type WithdrawFromGasKeyAction = {
  WithdrawFromGasKey: {
    amount: string;
    publicKey: string;
  };
};

export type AccessKey = {
  nonce: number;
  permission:
    | AccessKeyFunctionCallPermission
    | GasKeyFullAccessPermission
    | GasKeyFunctionCallPermission
    | string;
};

export type GasKeyFullAccessPermission = {
  GasKeyFullAccess: {
    balance: string;
    numNonces: number;
  };
};

export type GasKeyFunctionCallPermission = {
  GasKeyFunctionCall: {
    allowance: null | string;
    balance: string;
    methodNames: string[];
    numNonces: number;
    receiverId: string;
  };
};

export type AccessKeyFunctionCallPermission = {
  FunctionCall: {
    allowance: string;
    methodNames: string[];
    receiverId: string;
  };
};

export type DataReceiver = {
  dataId: string;
  receiverId: string;
};

export type IndexerTransactionWithOutcome = {
  outcome: ExecutionOutcomeWithReceipt;
  transaction: Transaction;
};

export type ExecutionOutcomeWithReceipt = {
  executionOutcome: {
    blockHash: string;
    id: string;
    outcome: {
      executorId: string;
      gasBurnt: number;
      logs: string[];
      metadata: {
        gasProfile: null | string;
        version: number;
      };
      receiptIds: string[];
      status: ExecutionStatus;
      tokensBurnt: string;
    };
    proof: ExecutionProof[];
  };
  receipt: null | Receipt;
  txHash: string;
};

export type ExecutionStatus =
  | {
      Failure: unknown;
    }
  | {
      SuccessReceiptId: string;
    }
  | {
      SuccessValue: string;
    }
  | {
      Unknown: unknown;
    };

export type ExecutionProof = {
  direction: string;
  hash: string;
};

export type Transaction = ExternalCallTransaction | SignedTransaction;

export type SignedTransaction = {
  actions: Action[];
  hash: string;
  kind?: 'signed';
  nonce: number;
  priorityFee: number;
  publicKey: string;
  receiverId: string;
  signature: string;
  signerId: string;
};

export type ExternalCallTransaction = {
  contractId: string;
  kind: 'external_call';
  payload: string;
  stateInit: null | string;
  transactionId: string;
};

export type StateChange = {
  cause: {
    receiptHash: string;
    type: string;
  };
  change: {
    accountId: string;
    keyBase64: string;
    valueBase64: string;
  };
  type: string;
};
