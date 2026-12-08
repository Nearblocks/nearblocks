import { createRequire } from 'module';

import { decodeBase64, encodeBase58, hexlify, Transaction } from 'ethers';
import { snakeCase, toUpper } from 'lodash-es';

import { logger } from 'nb-logger';
import {
  AccessKey,
  Action,
  DelegateNonce,
  ExecutionStatus,
  ExternalCallTransaction,
  NonDelegateAction,
  ReceiptEnum,
} from 'nb-neardata';
import {
  AccessKeyPermissionKind,
  ActionKind,
  ExecutionOutcomeStatus,
  ReceiptKind,
} from 'nb-types';
import { decodeUniversalStateInit } from 'nb-utils';

import {
  isAccessKeyFunctionCallPermission,
  isAddKeyAction,
  isDelegateAction,
  isDelegateV2Action,
  isDeleteAccountAction,
  isDeleteKeyAction,
  isDeployContractAction,
  isDeployGlobalContractAction,
  isDeployGlobalContractByAccountIdAction,
  isDeterministicStateInitAction,
  isFunctionCallAction,
  isGasKeyFullAccessPermission,
  isGasKeyFunctionCallPermission,
  isStakeAction,
  isTransferAction,
  isTransferToGasKeyAction,
  isUniversalStateInitAction,
  isUseGlobalContractAction,
  isUseGlobalContractByAccountIdAction,
  isWithdrawFromGasKeyAction,
} from '#libs/guards';
import sentry from '#libs/sentry';
import { AccessKeyPermission, ReceiptAction, RlpJson } from '#types/types';

const json = createRequire(import.meta.url)('nb-json');

export const jsonStringify = (args: unknown): string => json.stringify(args);

export const decodeArgs = <T>(args: string): T =>
  json.parse(Buffer.from(args, 'base64').toString());

export const mapExecutionStatus = (
  status: ExecutionStatus,
): ExecutionOutcomeStatus => {
  const key = toUpper(
    snakeCase(Object.keys(status)[0]),
  ) as keyof typeof ExecutionOutcomeStatus;

  return ExecutionOutcomeStatus[key];
};

export const mapReceiptKind = (receipt: ReceiptEnum): ReceiptKind => {
  const key = Object.keys(receipt)[0].toUpperCase() as keyof typeof ReceiptKind;

  return ReceiptKind[key];
};

const getCodeHash = (codeBase64: string) => {
  let code: null | string = null;

  try {
    code = encodeBase58(decodeBase64(codeBase64));
  } catch (error) {
    //
  }

  return code === null ? { code } : { code_hash: code };
};

const reportedUnknown = new Set<string>();

const reportUnknown = (name: string, payload: unknown) => {
  if (reportedUnknown.has(name)) return;

  reportedUnknown.add(name);
  logger.warn(`unknown ${name}`);
  sentry.captureMessage(`Unknown ${name}`, {
    extra: { payload: JSON.stringify(payload)?.slice(0, 1000) },
    fingerprint: ['unknown', name],
    level: 'error',
  });
};

const reportUnknownAction = (action: Action) => {
  const name =
    typeof action === 'string' ? action : (Object.keys(action ?? {})[0] ?? '');

  reportUnknown(`action kind: ${name}`, action);
};

const mapAccessKeyPermission = (
  permission: AccessKey['permission'],
): AccessKeyPermission => {
  if (isAccessKeyFunctionCallPermission(permission)) {
    return {
      permission_details: {
        allowance: permission.FunctionCall.allowance,
        method_names: permission.FunctionCall.methodNames,
        receiver_id: permission.FunctionCall.receiverId,
      },
      permission_kind: AccessKeyPermissionKind.FUNCTION_CALL,
    };
  }

  if (isGasKeyFunctionCallPermission(permission)) {
    return {
      permission_details: {
        allowance: permission.GasKeyFunctionCall.allowance,
        method_names: permission.GasKeyFunctionCall.methodNames,
        num_nonces: permission.GasKeyFunctionCall.numNonces,
        receiver_id: permission.GasKeyFunctionCall.receiverId,
      },
      permission_kind: AccessKeyPermissionKind.GAS_KEY_FUNCTION_CALL,
    };
  }

  if (isGasKeyFullAccessPermission(permission)) {
    return {
      permission_details: { num_nonces: permission.GasKeyFullAccess.numNonces },
      permission_kind: AccessKeyPermissionKind.GAS_KEY_FULL_ACCESS,
    };
  }

  if (permission !== 'FullAccess') {
    reportUnknown('access key permission', permission);
  }

  return { permission_kind: AccessKeyPermissionKind.FULL_ACCESS };
};

const mapDelegateNonce = (nonce: DelegateNonce) => {
  const variant = Object.values(nonce)[0];

  return variant.nonceIndex === undefined
    ? { nonce: variant.nonce }
    : { nonce: variant.nonce, nonce_index: variant.nonceIndex };
};

export const unwrapDelegate = (action: Action): NonDelegateAction[] | null => {
  if (isDelegateAction(action)) return action.Delegate.delegateAction.actions;

  if (isDelegateV2Action(action)) {
    return action.DelegateV2.delegateAction.V2.actions;
  }

  return null;
};

export const mapExternalCallAction = (
  transaction: ExternalCallTransaction,
): ReceiptAction => {
  let jsonArgs = null;

  try {
    jsonArgs = decodeArgs(transaction.payload);
  } catch (error) {
    //
  }

  return {
    args: jsonStringify({
      args_base64: jsonArgs === null ? transaction.payload : null,
      args_json: jsonArgs,
      deposit: '0',
      method_name: '__external_call',
      state_init: transaction.stateInit,
    }),
    kind: ActionKind.EXTERNAL_CALL,
    rlpHash: null,
  };
};

export const mapActionKind = (action: Action): ReceiptAction => {
  const kind = ActionKind.UNKNOWN;
  const args = {};
  let rlpHash = null;

  if (
    action === 'CreateAccount' ||
    (action && Object.keys(action)?.[0] === 'CreateAccount')
  ) {
    return {
      args: jsonStringify(args),
      kind: ActionKind.CREATE_ACCOUNT,
      rlpHash,
    };
  }

  if (isDeployContractAction(action)) {
    return {
      args: jsonStringify(getCodeHash(action.DeployContract.code)),
      kind: ActionKind.DEPLOY_CONTRACT,
      rlpHash,
    };
  }

  if (isDeployGlobalContractAction(action)) {
    return {
      args: jsonStringify(getCodeHash(action.DeployGlobalContract.code)),
      kind: ActionKind.DEPLOY_GLOBAL_CONTRACT,
      rlpHash,
    };
  }

  if (isDeployGlobalContractByAccountIdAction(action)) {
    return {
      args: jsonStringify(
        getCodeHash(action.DeployGlobalContractByAccountId.code),
      ),
      kind: ActionKind.DEPLOY_GLOBAL_CONTRACT_BY_ACCOUNT_ID,
      rlpHash,
    };
  }

  if (isUseGlobalContractAction(action)) {
    return {
      args: jsonStringify({ code_hash: action.UseGlobalContract.codeHash }),
      kind: ActionKind.USE_GLOBAL_CONTRACT,
      rlpHash,
    };
  }

  if (isUseGlobalContractByAccountIdAction(action)) {
    return {
      args: jsonStringify({
        account_id: action.UseGlobalContractByAccountId.accountId,
      }),
      kind: ActionKind.USE_GLOBAL_CONTRACT_BY_ACCOUNT_ID,
      rlpHash,
    };
  }

  if (isFunctionCallAction(action)) {
    let jsonArgs = null;

    try {
      jsonArgs = decodeArgs(action.FunctionCall.args);
      rlpHash = getRlpHash(action.FunctionCall.methodName, jsonArgs);
    } catch (error) {
      //
    }

    return {
      args: jsonStringify({
        args_base64: jsonArgs === null ? action.FunctionCall.args : null,
        args_json: jsonArgs,
        deposit: action.FunctionCall.deposit,
        gas: action.FunctionCall.gas,
        method_name: action.FunctionCall.methodName,
      }),
      kind: ActionKind.FUNCTION_CALL,
      rlpHash,
    };
  }

  if (isTransferAction(action)) {
    return {
      args: jsonStringify({ deposit: action.Transfer.deposit }),
      kind: ActionKind.TRANSFER,
      rlpHash,
    };
  }

  if (isStakeAction(action)) {
    return {
      args: jsonStringify({
        public_key: action.Stake.publicKey,
        stake: action.Stake.stake,
      }),
      kind: ActionKind.STAKE,
      rlpHash,
    };
  }

  if (isAddKeyAction(action)) {
    const permission = mapAccessKeyPermission(
      action.AddKey.accessKey.permission,
    );

    return {
      args: jsonStringify({
        access_key: {
          nonce: 0,
          permission,
        },
        public_key: action.AddKey.publicKey,
      }),
      kind: ActionKind.ADD_KEY,
      rlpHash,
    };
  }

  if (isDeleteKeyAction(action)) {
    return {
      args: jsonStringify({
        public_key: action.DeleteKey.publicKey,
      }),
      kind: ActionKind.DELETE_KEY,
      rlpHash,
    };
  }

  if (isDeleteAccountAction(action)) {
    return {
      args: jsonStringify({
        beneficiary_id: action.DeleteAccount.beneficiaryId,
      }),
      kind: ActionKind.DELETE_ACCOUNT,
      rlpHash,
    };
  }

  if (isDeterministicStateInitAction(action)) {
    return {
      args: jsonStringify(action.DeterministicStateInit),
      kind: ActionKind.DETERMINISTIC_STATE_INIT,
      rlpHash,
    };
  }

  if (isUniversalStateInitAction(action)) {
    const { deposit, stateInit } = action.UniversalStateInit;
    const decoded = decodeUniversalStateInit(stateInit);

    return {
      args: jsonStringify(
        decoded ? { deposit, ...decoded } : { deposit, state_init: stateInit },
      ),
      kind: ActionKind.UNIVERSAL_STATE_INIT,
      rlpHash,
    };
  }

  if (isTransferToGasKeyAction(action)) {
    return {
      args: jsonStringify({
        deposit: action.TransferToGasKey.deposit,
        public_key: action.TransferToGasKey.publicKey,
      }),
      kind: ActionKind.TRANSFER_TO_GAS_KEY,
      rlpHash,
    };
  }

  if (isWithdrawFromGasKeyAction(action)) {
    return {
      args: jsonStringify({
        amount: action.WithdrawFromGasKey.amount,
        public_key: action.WithdrawFromGasKey.publicKey,
      }),
      kind: ActionKind.WITHDRAW_FROM_GAS_KEY,
      rlpHash,
    };
  }

  if (isDelegateAction(action)) {
    const delegateAction = action.Delegate.delegateAction;

    return {
      args: jsonStringify({
        max_block_height: delegateAction.maxBlockHeight,
        nonce: delegateAction.nonce,
        public_key: delegateAction.publicKey,
        receiver_id: delegateAction.receiverId,
        sender_id: delegateAction.senderId,
        signature: action.Delegate.signature,
      }),
      kind: ActionKind.DELEGATE_ACTION,
      rlpHash,
    };
  }

  if (isDelegateV2Action(action)) {
    const delegateAction = action.DelegateV2.delegateAction.V2;

    return {
      args: jsonStringify({
        max_block_height: delegateAction.maxBlockHeight,
        ...mapDelegateNonce(delegateAction.nonce),
        public_key: delegateAction.publicKey,
        receiver_id: delegateAction.receiverId,
        sender_id: delegateAction.senderId,
        signature: action.DelegateV2.signature,
      }),
      kind: ActionKind.DELEGATE_ACTION,
      rlpHash,
    };
  }

  reportUnknownAction(action);

  return {
    args: jsonStringify(args),
    kind,
    rlpHash,
  };
};

export const errorHandler = (error: Error) => {
  logger.error(error);
  sentry.captureException(error);
};

export const getRlpHash = (method: string, args: unknown) => {
  if (method !== 'rlp_execute') return null;

  try {
    const rlpArgs = (args as RlpJson)?.tx_bytes_b64;

    if (rlpArgs) {
      const decoded = decodeRlp(rlpArgs);

      return decoded.hash;
    }

    return null;
  } catch (error) {
    return null;
  }
};

export const decodeRlp = (args: string) => {
  const base64 = decodeBase64(args);
  const hexString = hexlify(base64);

  return Transaction.from(hexString);
};

export const difference = <T>(arr1: T[], arr2: T[]): T[] => {
  const set2 = new Set(arr2);

  return arr1.filter((item) => !set2.has(item));
};

export const getExecutionResult = (status: ExecutionStatus) => {
  return jsonStringify(Object.values(status)[0]);
};
