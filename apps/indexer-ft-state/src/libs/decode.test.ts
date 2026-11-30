import { describe, expect, it } from 'vitest';

import { splitAccountKey } from '#libs/decode';
import { borshKey } from '#testing/helpers';

describe('splitAccountKey', () => {
  it.each(['00', '61', '08', '6674', '62616c616e636573', ''])(
    'splits prefix %s from the account',
    (prefix) => {
      const result = splitAccountKey(borshKey(prefix, 'aiman32.near'));

      expect(result?.account).toBe('aiman32.near');
      expect(result?.prefix.toString('hex')).toBe(prefix);
    },
  );

  it('decodes implicit accounts', () => {
    const account = 'a'.repeat(64);

    expect(splitAccountKey(borshKey('00', account))?.account).toBe(account);
  });

  it('splits a raw account name after a one byte prefix', () => {
    const result = splitAccountKey(Buffer.from('bwallet.intear.near'));

    expect(result?.account).toBe('wallet.intear.near');
    expect(result?.prefix.toString('hex')).toBe('62');
    expect(
      splitAccountKey(
        Buffer.concat([Buffer.from('b'), Buffer.from('a'.repeat(64))]),
      )?.account,
    ).toBe('a'.repeat(64));
  });

  it.each([
    ['named', 'alice.near'],
    ['sub account', 'a.b.c.near'],
    ['near implicit', 'ab'.repeat(32)],
    ['eth implicit', `0x${'ab12'.repeat(10)}`],
    ['deterministic', `0s${'cd34'.repeat(10)}`],
    ['universal', '0uvjkhh8nsdtth98wq1k8hka97gw9e0yvga4a4th3vj0jqwa91y4yg'],
    ['top level', 'near'],
  ])('decodes %s accounts in both key shapes', (_name, account) => {
    expect(splitAccountKey(borshKey('00', account))?.account).toBe(account);
    expect(splitAccountKey(Buffer.from(`b${account}`))?.account).toBe(account);
  });

  it('prefers the length prefixed shape when it matches', () => {
    const result = splitAccountKey(borshKey('62', 'a.near'));

    expect(result?.account).toBe('a.near');
    expect(result?.prefix.toString('hex')).toBe('62');
  });

  it('rejects keys without an account', () => {
    expect(splitAccountKey(Buffer.from('STATE'))).toBeNull();
    expect(splitAccountKey(Buffer.from('u'))).toBeNull();
    expect(splitAccountKey(Buffer.from('s'))).toBeNull();
    expect(splitAccountKey(Buffer.from('b'))).toBeNull();
    expect(splitAccountKey(Buffer.from('b' + 'a'.repeat(65)))).toBeNull();
    expect(splitAccountKey(Buffer.from('bNot Valid'))).toBeNull();
    expect(splitAccountKey(Buffer.from([0x62, 0xff, 0xfe, 0x61]))).toBeNull();
  });

  it('rejects an invalid account id', () => {
    expect(splitAccountKey(borshKey('00', 'Not Valid!'))).toBeNull();
  });

  it('rejects prefixes longer than 16 bytes', () => {
    expect(splitAccountKey(borshKey('00'.repeat(17), 'a.near'))).toBeNull();
  });
});
