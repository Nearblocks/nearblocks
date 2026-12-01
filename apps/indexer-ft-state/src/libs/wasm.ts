const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d];
const WASM_HEADER_LENGTH = 8;
const EXPORT_SECTION = 7;
const FUNCTION_KIND = 0;
const MAX_LEB_SHIFT = 35;

const readLeb = (
  buffer: Buffer,
  start: number,
): { next: number; value: number } => {
  let value = 0;
  let shift = 0;
  let offset = start;

  for (;;) {
    if (offset >= buffer.length) {
      throw new Error('wasm: unexpected end of code');
    }

    const byte = buffer[offset];

    offset += 1;
    value += (byte & 0x7f) * 2 ** shift;

    if ((byte & 0x80) === 0) return { next: offset, value };

    shift += 7;

    if (shift > MAX_LEB_SHIFT) throw new Error('wasm: invalid leb128');
  }
};

export const hasWasmHeader = (code: Buffer): boolean =>
  code.length >= WASM_HEADER_LENGTH &&
  WASM_MAGIC.every((byte, index) => code[index] === byte);

export const readFunctionExports = (code: Buffer): Set<string> => {
  if (!hasWasmHeader(code)) throw new Error('wasm: invalid header');

  const names = new Set<string>();
  let offset = WASM_HEADER_LENGTH;

  while (offset < code.length) {
    const id = code[offset];
    const size = readLeb(code, offset + 1);
    const end = size.next + size.value;

    if (end > code.length) throw new Error('wasm: section out of bounds');

    if (id === EXPORT_SECTION) {
      const count = readLeb(code, size.next);
      let cursor = count.next;

      for (let index = 0; index < count.value; index++) {
        const length = readLeb(code, cursor);
        const nameEnd = length.next + length.value;

        if (nameEnd >= end) throw new Error('wasm: export out of bounds');

        const name = code.subarray(length.next, nameEnd).toString('utf8');
        const kind = code[nameEnd];
        const position = readLeb(code, nameEnd + 1);

        if (kind === FUNCTION_KIND) names.add(name);

        cursor = position.next;
      }

      return names;
    }

    offset = end;
  }

  return names;
};
