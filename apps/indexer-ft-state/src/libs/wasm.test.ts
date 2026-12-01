import { describe, expect, it } from 'vitest';

import { hasWasmHeader, readFunctionExports } from '#libs/wasm';
import { FT_NAMES, wasm } from '#testing/helpers';

describe('readFunctionExports', () => {
  it('reads exported function names', () => {
    expect([...readFunctionExports(wasm(FT_NAMES))].sort()).toEqual(
      [...FT_NAMES].sort(),
    );
  });

  it('skips sections before the export section', () => {
    expect(readFunctionExports(wasm(['new'], { leading: true }))).toEqual(
      new Set(['new']),
    );
  });

  it('returns an empty set when there is no export section', () => {
    expect(
      readFunctionExports(Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])),
    ).toEqual(new Set());
  });

  it('rejects code without the wasm header', () => {
    expect(() => readFunctionExports(Buffer.from('not wasm at all'))).toThrow(
      'wasm: invalid header',
    );
  });

  it('rejects a truncated section', () => {
    const code = wasm(FT_NAMES);

    expect(() =>
      readFunctionExports(code.subarray(0, code.length - 6)),
    ).toThrow('wasm: section out of bounds');
  });
});

describe('hasWasmHeader', () => {
  it('accepts the wasm magic and version', () => {
    expect(hasWasmHeader(wasm(FT_NAMES))).toBe(true);
  });

  it('rejects other bytes, such as a static archive deployed as code', () => {
    expect(hasWasmHeader(Buffer.from('!<arch>\n/               0'))).toBe(
      false,
    );
    expect(hasWasmHeader(Buffer.alloc(0))).toBe(false);
    expect(hasWasmHeader(Buffer.from([0, 0x61, 0x73, 0x6d]))).toBe(false);
  });
});
