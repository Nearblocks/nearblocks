import { retry } from 'nb-utils';

import { AuditRpc, GlobalFetcher } from '#types/types';

const TIMEOUT_MS = 30_000;
const PROBE_DEPTH = 200;
const ABSENT_ERRORS = new Set(['NO_CONTRACT_CODE', 'UNKNOWN_ACCOUNT']);
const BLOCK_ERRORS = new Set([
  'GARBAGE_COLLECTED_BLOCK',
  'NOT_SYNCED_YET',
  'UNKNOWN_BLOCK',
]);

export type RpcErrorKind = 'absent' | 'block' | 'transport' | 'unsupported';

export class RpcError extends Error {
  readonly kind: RpcErrorKind;

  constructor(kind: RpcErrorKind, message: string) {
    super(message);
    this.kind = kind;
    this.name = 'RpcError';
  }
}

type RpcBody = {
  error?: { cause?: { name?: string }; message?: string; name?: string };
  result?: Record<string, unknown> & { error?: string };
};

const once = async (
  url: string,
  method: string,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>> => {
  let body: RpcBody;

  try {
    const response = await fetch(url, {
      body: JSON.stringify({ id: 'ft-state', jsonrpc: '2.0', method, params }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    body = (await response.json()) as RpcBody;
  } catch (error) {
    throw new RpcError('transport', `rpc ${method} failed: ${String(error)}`);
  }

  if (body.error) {
    const name = body.error.cause?.name ?? body.error.name ?? '';

    throw new RpcError(
      ABSENT_ERRORS.has(name)
        ? 'absent'
        : BLOCK_ERRORS.has(name)
          ? 'block'
          : 'transport',
      `rpc ${method} failed: ${name || body.error.message || 'unknown error'}`,
    );
  }

  if (!body.result) throw new RpcError('transport', `rpc ${method}: no result`);

  if (typeof body.result.error === 'string') {
    throw new RpcError('unsupported', body.result.error);
  }

  return body.result;
};

const send = async (
  url: string,
  method: string,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>> => {
  const failure: { error: null | RpcError } = { error: null };

  const result = await retry(
    async () => {
      try {
        return await once(url, method, params);
      } catch (error) {
        if (error instanceof RpcError && error.kind !== 'transport') {
          failure.error = error;

          return null;
        }

        throw error;
      }
    },
    { exponential: true, retries: 5 },
  );

  if (failure.error) throw failure.error;

  return result as Record<string, unknown>;
};

const queryCode = async (
  url: string,
  params: Record<string, string>,
): Promise<string> => {
  const result = await send(url, 'query', { ...params, finality: 'final' });
  const code = result.code_base64;

  if (typeof code !== 'string') {
    throw new RpcError('transport', `rpc ${params.request_type}: no code`);
  }

  return code;
};

const required = (url?: string) => {
  if (!url) throw new Error('RPC_URL is required');

  return url;
};

export const createGlobalFetcher = (url?: string): GlobalFetcher => ({
  byAccount: (accountId) =>
    queryCode(required(url), {
      account_id: accountId,
      request_type: 'view_global_contract_code_by_account_id',
    }),
  byHash: (hash) =>
    queryCode(required(url), {
      code_hash: hash,
      request_type: 'view_global_contract_code',
    }),
});

const callView = async (
  url: string,
  contract: string,
  method: string,
  args: Record<string, string>,
  blockHeight: number,
): Promise<bigint> => {
  const result = await send(url, 'query', {
    account_id: contract,
    args_base64: Buffer.from(JSON.stringify(args)).toString('base64'),
    block_id: blockHeight,
    method_name: method,
    request_type: 'call_function',
  });

  const bytes = result.result;

  if (!Array.isArray(bytes)) {
    throw new RpcError('transport', `rpc ${method}: no result bytes`);
  }

  const value = JSON.parse(Buffer.from(bytes as number[]).toString('utf8'));

  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new RpcError('unsupported', `${method} returned ${typeof value}`);
  }

  try {
    return BigInt(value);
  } catch {
    throw new RpcError('unsupported', `${method} returned ${String(value)}`);
  }
};

export const createAuditRpc = (url?: string): AuditRpc => ({
  balanceOf: (contract, account, blockHeight) =>
    callView(
      required(url),
      contract,
      'ft_balance_of',
      { account_id: account },
      blockHeight,
    ),
  probe: async () => {
    const endpoint = required(url);
    const head = await send(endpoint, 'block', { finality: 'final' });
    const height = (head.header as { height?: number } | undefined)?.height;

    if (!height) throw new Error('rpc: could not read the head block height');

    await send(endpoint, 'block', { block_id: height - PROBE_DEPTH });
  },
  totalSupply: (contract, blockHeight) =>
    callView(required(url), contract, 'ft_total_supply', {}, blockHeight),
});
