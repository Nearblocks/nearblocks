import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAuditRpc, createGlobalFetcher, RpcError } from '#libs/rpc';

const encode = (value: unknown) =>
  Array.from(Buffer.from(JSON.stringify(value)));

const answer = (body: unknown) =>
  ({ json: async () => body }) as unknown as Response;

const stub = (...answers: (Error | Response)[]) => {
  const fetchMock = vi.fn(async () => {
    const next = answers.shift();

    if (next instanceof Error) throw next;

    return next as Response;
  });

  vi.stubGlobal('fetch', fetchMock);

  return fetchMock;
};

const sent = (fetchMock: ReturnType<typeof stub>, call = 0) =>
  JSON.parse(
    (fetchMock.mock.calls[call] as unknown as [string, RequestInit])[1]
      .body as string,
  );

afterEach(() => vi.unstubAllGlobals());

describe('createGlobalFetcher', () => {
  it('fails clearly when RPC_URL is not set', () => {
    const fetcher = createGlobalFetcher(undefined);

    expect(() => fetcher.byHash('hash')).toThrow('RPC_URL is required');
    expect(() => fetcher.byAccount('global.near')).toThrow(
      'RPC_URL is required',
    );
  });

  it('asks for the final code of a hash', async () => {
    const fetchMock = stub(answer({ result: { code_base64: 'AGFzbQ==' } }));

    expect(await createGlobalFetcher('http://rpc').byHash('h1')).toBe(
      'AGFzbQ==',
    );
    expect(sent(fetchMock).params).toEqual({
      code_hash: 'h1',
      finality: 'final',
      request_type: 'view_global_contract_code',
    });
  });
});

describe('createGlobalFetcher empty and missing code', () => {
  it('accepts a global contract deployed with empty code', async () => {
    stub(
      answer({
        result: {
          code_base64: '',
          hash: 'GKot5hBsd81kMupNCXHaqbhv3huEbxAFMLnpcX2hniwn',
        },
      }),
    );

    expect(
      await createGlobalFetcher('http://rpc').byHash(
        'GKot5hBsd81kMupNCXHaqbhv3huEbxAFMLnpcX2hniwn',
      ),
    ).toBe('');
  });

  it('still fails when the answer has no code field', async () => {
    stub(answer({ result: { hash: 'h1' } }));

    await expect(
      createGlobalFetcher('http://rpc').byHash('h1'),
    ).rejects.toThrow('no code');
  });
});

describe('createAuditRpc', () => {
  it('reads the total supply at a block', async () => {
    const fetchMock = stub(answer({ result: { result: encode('1234') } }));

    const supply = await createAuditRpc('http://rpc').totalSupply(
      'wrap.near',
      226901229,
    );

    expect(supply).toBe(1234n);
    expect(sent(fetchMock)).toMatchObject({
      method: 'query',
      params: {
        account_id: 'wrap.near',
        args_base64: Buffer.from('{}').toString('base64'),
        block_id: 226901229,
        method_name: 'ft_total_supply',
        request_type: 'call_function',
      },
    });
  });

  it('reads a balance at a block with the account as argument', async () => {
    const fetchMock = stub(
      answer({ result: { result: encode('346150910432477354815514423') } }),
    );

    const balance = await createAuditRpc('http://rpc').balanceOf(
      'wrap.near',
      'via-trading.near',
      226901229,
    );

    expect(balance).toBe(346150910432477354815514423n);
    expect(sent(fetchMock).params).toMatchObject({
      args_base64: Buffer.from(
        JSON.stringify({ account_id: 'via-trading.near' }),
      ).toString('base64'),
      block_id: 226901229,
      method_name: 'ft_balance_of',
    });
  });

  it('maps a deleted contract account to an absent error without retrying', async () => {
    const fetchMock = stub(
      answer({
        error: {
          cause: { name: 'UNKNOWN_ACCOUNT' },
          name: 'HANDLER_ERROR',
        },
      }),
    );

    await expect(
      createAuditRpc('http://rpc').totalSupply('gone.testnet', 283583800),
    ).rejects.toMatchObject({ kind: 'absent', name: 'RpcError' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('maps a garbage collected block to a block error without retrying', async () => {
    const fetchMock = stub(
      answer({ error: { cause: { name: 'GARBAGE_COLLECTED_BLOCK' } } }),
    );

    await expect(
      createAuditRpc('http://rpc').totalSupply('wrap.near', 1),
    ).rejects.toMatchObject({ kind: 'block', name: 'RpcError' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('maps a contract execution failure to unsupported without retrying', async () => {
    const fetchMock = stub(
      answer({
        result: {
          error: 'wasm execution failed with error: MethodResolveError',
        },
      }),
    );

    const failure = await createAuditRpc('http://rpc')
      .totalSupply('intents.near', 1)
      .catch((error) => error);

    expect(failure).toBeInstanceOf(RpcError);
    expect(failure.kind).toBe('unsupported');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries transport failures', async () => {
    const fetchMock = stub(
      new Error('socket hang up'),
      answer({ result: { result: encode('7') } }),
    );

    expect(await createAuditRpc('http://rpc').totalSupply('t.near', 5)).toBe(
      7n,
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('probes a block a few hundred blocks behind head', async () => {
    const fetchMock = stub(
      answer({ result: { header: { height: 1000 } } }),
      answer({ result: { header: { height: 800 } } }),
    );

    await createAuditRpc('http://rpc').probe();

    expect(sent(fetchMock, 0)).toMatchObject({
      method: 'block',
      params: { finality: 'final' },
    });
    expect(sent(fetchMock, 1)).toMatchObject({
      method: 'block',
      params: { block_id: 800 },
    });
  });

  it('fails the probe when the node cannot serve the block', async () => {
    stub(
      answer({ result: { header: { height: 1000 } } }),
      answer({ error: { cause: { name: 'UNKNOWN_BLOCK' } } }),
    );

    await expect(createAuditRpc('http://rpc').probe()).rejects.toMatchObject({
      kind: 'block',
    });
  });
});
