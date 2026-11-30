import { isAccountId } from 'nb-utils';

import { AccountKey } from '#types/types';

const LENGTH_BYTES = 4;
const MAX_PREFIX_BYTES = 16;
const RAW_PREFIX_BYTES = 1;

export const splitAccountKey = (key: Buffer): AccountKey | null => {
  const last = Math.min(MAX_PREFIX_BYTES, key.length - LENGTH_BYTES);

  for (let offset = 0; offset <= last; offset++) {
    const length = key.readUInt32LE(offset);

    if (offset + LENGTH_BYTES + length !== key.length) continue;

    const account = key.subarray(offset + LENGTH_BYTES).toString('utf8');

    if (isAccountId(account)) {
      return { account, prefix: key.subarray(0, offset) };
    }
  }

  if (key.length <= RAW_PREFIX_BYTES) return null;

  const raw = key.subarray(RAW_PREFIX_BYTES).toString('utf8');

  if (isAccountId(raw)) {
    return { account: raw, prefix: key.subarray(0, RAW_PREFIX_BYTES) };
  }

  return null;
};
