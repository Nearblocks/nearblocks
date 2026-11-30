import {
  Action,
  ActionReceipt,
  DeployGlobalContractByAccountIdAction,
  DeterministicStateInitAction,
  ExecutionStatus,
  ReceiptEnum,
  UniversalStateInitAction,
  UseGlobalContractAction,
  UseGlobalContractByAccountIdAction,
} from 'nb-neardata';
import { StateChangeValueView } from 'nb-types';

import {
  ContractCodeDeletion,
  ContractCodeUpdate,
  DataDeletion,
  DataUpdate,
} from '#types/types';

type Typed = { type: string };

export const isDataUpdate = <T extends Typed>(
  stateChange: T,
): stateChange is { change: DataUpdate } & T =>
  stateChange.type === StateChangeValueView.DataUpdate;

export const isDataDeletion = <T extends Typed>(
  stateChange: T,
): stateChange is { change: DataDeletion } & T =>
  stateChange.type === StateChangeValueView.DataDeletion;

export const isContractCodeUpdate = <T extends Typed>(
  stateChange: T,
): stateChange is { change: ContractCodeUpdate } & T =>
  stateChange.type === StateChangeValueView.ContractCodeUpdate;

export const isContractCodeDeletion = <T extends Typed>(
  stateChange: T,
): stateChange is { change: ContractCodeDeletion } & T =>
  stateChange.type === StateChangeValueView.ContractCodeDeletion;

export const isActionReceipt = (
  receipt: ReceiptEnum,
): receipt is ActionReceipt => (receipt as ActionReceipt).Action !== undefined;

export const isExecutionSuccess = (status: ExecutionStatus): boolean =>
  'SuccessValue' in status || 'SuccessReceiptId' in status;

export const isDeployGlobalContractByAccountIdAction = (
  action: Action,
): action is DeployGlobalContractByAccountIdAction =>
  (action as DeployGlobalContractByAccountIdAction)
    .DeployGlobalContractByAccountId !== undefined;

export const isUseGlobalContractAction = (
  action: Action,
): action is UseGlobalContractAction =>
  (action as UseGlobalContractAction).UseGlobalContract !== undefined;

export const isUseGlobalContractByAccountIdAction = (
  action: Action,
): action is UseGlobalContractByAccountIdAction =>
  (action as UseGlobalContractByAccountIdAction)
    .UseGlobalContractByAccountId !== undefined;

export const isDeterministicStateInitAction = (
  action: Action,
): action is DeterministicStateInitAction =>
  (action as DeterministicStateInitAction).DeterministicStateInit !== undefined;

export const isUniversalStateInitAction = (
  action: Action,
): action is UniversalStateInitAction =>
  (action as UniversalStateInitAction).UniversalStateInit !== undefined;
