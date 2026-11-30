import { FTMessage } from '#types/types';

export type Cursor = { hash: null | string; height: null | number };

export const checkContinuity = (
  header: FTMessage['block']['header'],
  last: Cursor,
): void => {
  if (last.hash === null) return;

  if (header.prevHash !== last.hash) {
    throw new Error(
      `block ${header.height} does not follow block ${last.height}: ` +
        `prev hash ${header.prevHash}, expected ${last.hash}`,
    );
  }
};

export const CURSOR_VERSION = 2;

export const assertCursorVersion = (
  value: null | Record<string, unknown> | undefined,
): void => {
  if (!value?.sync) return;

  if (value.version !== CURSOR_VERSION) {
    throw new Error(
      'ft_state cursor was written by an older indexer: run the resync ' +
        '(truncate the ft_state tables and delete the ft_state and ' +
        'ft_state_holders settings) before starting this version',
    );
  }
};
