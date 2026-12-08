import { ActionKind } from 'nb-types';

export type NearPrice = {
  closing: boolean;
  date: string;
  price: null | string;
};

type Action = {
  action: string;
  method: null | string;
};

export const isCallAction = (action: string) =>
  action === ActionKind.FUNCTION_CALL || action === ActionKind.EXTERNAL_CALL;

export const actionMethod = (actions: Action[]) => {
  const count = actions?.length || 0;

  if (!count) return 'Unknown';
  if (count > 2) return 'Batch Txn';

  const action = actions[0];

  if (isCallAction(action.action)) {
    return action.method ?? 'Unknown';
  }

  return action.action;
};

export const txnFee = () => {};
