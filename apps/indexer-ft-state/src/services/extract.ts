import {
  ExecutionOutcomeWithReceipt,
  Message,
  StateChange as RawStateChange,
  Shard,
} from 'nb-neardata';
import {
  decodeUniversalStateInit,
  getGlobalContractIdentifier,
} from 'nb-utils';

import {
  isActionReceipt,
  isContractCodeDeletion,
  isContractCodeUpdate,
  isDataDeletion,
  isDataUpdate,
  isDeployGlobalContractByAccountIdAction,
  isDeterministicStateInitAction,
  isExecutionSuccess,
  isUniversalStateInitAction,
  isUseGlobalContractAction,
  isUseGlobalContractByAccountIdAction,
} from '#libs/guards';
import {
  CodeAction,
  FTMessage,
  FTOutcome,
  FTShard,
  StateChange,
} from '#types/types';

const globalUse = (
  identifier: { accountId: null | string; codeHash: null | string } | null,
): CodeAction[] => {
  if (!identifier) return [];

  if (identifier.codeHash) {
    return [{ hash: identifier.codeHash, type: 'use_global' }];
  }

  if (identifier.accountId) {
    return [{ accountId: identifier.accountId, type: 'use_global_account' }];
  }

  return [];
};

const extractActions = (outcome: ExecutionOutcomeWithReceipt): CodeAction[] => {
  const receipt = outcome.receipt;

  if (!receipt || !isActionReceipt(receipt.receipt)) return [];
  if (!isExecutionSuccess(outcome.executionOutcome.outcome.status)) return [];

  const actions: CodeAction[] = [];

  for (const action of receipt.receipt.Action.actions) {
    if (isDeployGlobalContractByAccountIdAction(action)) {
      actions.push({ type: 'deploy_global_account' });
    } else if (isUseGlobalContractAction(action)) {
      actions.push({
        hash: action.UseGlobalContract.codeHash,
        type: 'use_global',
      });
    } else if (isUseGlobalContractByAccountIdAction(action)) {
      actions.push({
        accountId: action.UseGlobalContractByAccountId.accountId,
        type: 'use_global_account',
      });
    } else if (isDeterministicStateInitAction(action)) {
      actions.push(
        ...globalUse(
          getGlobalContractIdentifier(action.DeterministicStateInit.code),
        ),
      );
    } else if (isUniversalStateInitAction(action)) {
      const stateInit = decodeUniversalStateInit(
        action.UniversalStateInit.stateInit,
      );

      if (!stateInit) {
        throw new Error(
          `Malformed UniversalStateInit in successful receipt ${receipt.receiptId}`,
        );
      }

      if (!stateInit.code) continue;

      actions.push(
        ...globalUse(
          getGlobalContractIdentifier(
            'account_id' in stateInit.code
              ? { accountId: stateInit.code.account_id }
              : { hash: stateInit.code.hash },
          ),
        ),
      );
    }
  }

  return actions;
};

const extractOutcome = (
  outcome: ExecutionOutcomeWithReceipt,
): FTOutcome | null => {
  const actions = extractActions(outcome);

  if (!actions.length || !outcome.receipt) return null;

  return {
    actions,
    receiptId: outcome.receipt.receiptId,
    receiverId: outcome.receipt.receiverId,
  };
};

const extractStateChanges = (
  changes: RawStateChange[],
): StateChange<unknown>[] => {
  const kept: StateChange<unknown>[] = [];

  changes.forEach((change, index) => {
    if (
      isDataUpdate(change) ||
      isDataDeletion(change) ||
      isContractCodeUpdate(change) ||
      isContractCodeDeletion(change)
    ) {
      kept.push({
        cause: change.cause,
        change: change.change,
        index,
        type: change.type,
      } as StateChange<unknown>);
    }
  });

  return kept;
};

const extractShard = (shard: Shard): FTShard => ({
  receiptExecutionOutcomes: shard.receiptExecutionOutcomes.flatMap(
    (outcome) => extractOutcome(outcome) ?? [],
  ),
  shardId: shard.shardId,
  stateChanges: extractStateChanges(shard.stateChanges),
});

export const extractMessage = (message: Message): FTMessage => ({
  block: {
    header: {
      hash: message.block.header.hash,
      height: message.block.header.height,
      prevHash: message.block.header.prevHash,
      timestampNanosec: message.block.header.timestampNanosec,
    },
  },
  shards: message.shards.map(extractShard),
});
