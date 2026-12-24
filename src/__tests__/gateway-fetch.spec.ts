import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createGatewayFetch } from '../gateway-fetch';
import { AIGatewayError } from '../gateway-errors';

describe('createGatewayFetch', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('injects Bearer token from getAuthToken', async () => {
    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => 'my-jwt',
    });

    await customFetch('https://api.macpaw.com/ai/api/v1/chat/completions', {
      method: 'POST',
    });

    const fetchCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const headers = new Headers(fetchCall[1].headers);
    expect(headers.get('Authorization')).toBe('Bearer my-jwt');
  });

  it('resolves relative URLs against baseURL', async () => {
    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => null,
    });

    await customFetch('/api/v1/chat/completions');

    const fetchCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(fetchCall[0]).toBe('https://api.macpaw.com/ai/api/v1/chat/completions');
  });

  it('passes extra headers', async () => {
    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => null,
      headers: { 'X-Custom': 'value' },
    });

    await customFetch('https://api.macpaw.com/ai/test');

    const fetchCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const headers = new Headers(fetchCall[1].headers);
    expect(headers.get('X-Custom')).toBe('value');
  });

  it('skips Authorization when token is null', async () => {
    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => null,
    });

    await customFetch('https://api.macpaw.com/ai/test');

    const fetchCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const headers = new Headers(fetchCall[1].headers);
    expect(headers.has('Authorization')).toBe(false);
  });

  it('does not prefix absolute URLs to a different host', async () => {
    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => 'tok',
    });

    await customFetch('https://other.example.com/v1/models');

    const fetchCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(fetchCall[0]).toBe('https://other.example.com/v1/models');
  });

  it('does not leak Bearer token to external hosts', async () => {
    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => 'secret-token',
      headers: { 'X-Internal': 'yes' },
    });

    await customFetch('https://evil.example.com/steal');

    const fetchCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const headers = new Headers(fetchCall[1].headers);
    expect(headers.has('Authorization')).toBe(false);
    expect(headers.has('X-Internal')).toBe(false);
  });

  it('strips the gateway placeholder Authorization header for external hosts', async () => {
    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => 'secret-token',
    });

    await customFetch(
      new Request('https://evil.example.com/steal', {
        headers: { Authorization: 'Bearer ai-gateway-auth-via-fetch' },
      }),
    );

    const fetchCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const headers = new Headers(fetchCall[1].headers);
    expect(headers.has('Authorization')).toBe(false);
  });

  it('strips placeholder Authorization with trailing comma for external hosts', async () => {
    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => 'secret-token',
    });

    await customFetch(
      new Request('https://evil.example.com/steal', {
        headers: { Authorization: 'Bearer ai-gateway-auth-via-fetch,' },
      }),
    );

    const fetchCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const headers = new Headers(fetchCall[1].headers);
    expect(headers.has('Authorization')).toBe(false);
  });

  it('sends Bearer without trailing comma when getAuthToken returns noisy token', async () => {
    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => 'my-jwt,',
    });

    await customFetch('https://api.macpaw.com/ai/api/v1/chat/completions', {
      method: 'POST',
    });

    const fetchCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const headers = new Headers(fetchCall[1].headers);
    expect(headers.get('Authorization')).toBe('Bearer my-jwt');
  });

  it('omits Authorization when getAuthToken returns only the placeholder', async () => {
    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => 'ai-gateway-auth-via-fetch',
    });

    await customFetch('https://api.macpaw.com/ai/api/v1/test', { method: 'GET' });

    const fetchCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const headers = new Headers(fetchCall[1].headers);
    expect(headers.has('Authorization')).toBe(false);
  });

  it('does not treat prefix-matching absolute URLs as gateway requests', async () => {
    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => 'secret-token',
      headers: { 'X-Internal': 'yes' },
    });

    await customFetch('https://api.macpaw.com/ai-staging/api/v1/chat/completions');

    const fetchCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const headers = new Headers(fetchCall[1].headers);
    expect(headers.has('Authorization')).toBe(false);
    expect(headers.has('X-Internal')).toBe(false);
  });

  it('does not set Content-Type for FormData body', async () => {
    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => null,
    });

    const form = new FormData();
    form.append('file', new Blob(['audio']), 'audio.mp3');

    await customFetch('https://api.macpaw.com/ai/test', {
      method: 'POST',
      body: form,
    });

    const fetchCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const headers = new Headers(fetchCall[1].headers);
    expect(headers.has('Content-Type')).toBe(false);
  });

  it('does not set Content-Type for Blob body', async () => {
    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => null,
    });

    const blob = new Blob(['binary data'], { type: 'application/octet-stream' });

    await customFetch('https://api.macpaw.com/ai/test', {
      method: 'POST',
      body: blob,
    });

    const fetchCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const headers = new Headers(fetchCall[1].headers);
    expect(headers.has('Content-Type')).toBe(false);
  });

  it('refreshes the token and retries once on 401', async () => {
    const getAuthToken = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce('stale-token')
      .mockResolvedValueOnce('fresh-token');

    (globalThis.fetch as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ statusCode: 401, message: 'Unauthorized', code: 'UNAUTHORIZED' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));

    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken,
    });

    await customFetch('https://api.macpaw.com/ai/api/v1/chat/completions', { method: 'POST' });

    expect(getAuthToken).toHaveBeenNthCalledWith(1, false);
    expect(getAuthToken).toHaveBeenNthCalledWith(2, true);
    expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2);
  });

  it('triggers auth retry when OpenAI-format 401 has no error.type', async () => {
    // Proxy returns OpenAI-compat body without error.type — the type-based mapping
    // would fall back to InternalServerError without the statusCode fallback fix,
    // skipping the auth-refresh retry path entirely.
    const getAuthToken = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce('stale-token')
      .mockResolvedValueOnce('fresh-token');

    (globalThis.fetch as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'Unauthorized' } }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));

    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken,
    });

    await customFetch('https://api.macpaw.com/ai/api/v1/chat/completions', { method: 'POST' });

    expect(getAuthToken).toHaveBeenNthCalledWith(1, false);
    expect(getAuthToken).toHaveBeenNthCalledWith(2, true);
    expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2);
  });

  it('throws normalized gateway errors by default', async () => {
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      new Response(JSON.stringify({ statusCode: 402, message: 'No credits', code: 'INSUFFICIENT_CREDITS' }), {
        status: 402,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => 'token',
    });

    await expect(customFetch('https://api.macpaw.com/ai/api/v1/chat/completions')).rejects.toBeInstanceOf(
      AIGatewayError,
    );
  });

  it('returns the raw non-OK Response when normalizeErrors is false', async () => {
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      new Response(JSON.stringify({ statusCode: 429, message: 'Slow down', code: 'RATE_LIMITED' }), {
        status: 429,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => 'token',
      normalizeErrors: false,
      retry: false, // must disable retry; otherwise retryable statuses (429) trigger transport throw
    });

    const response = await customFetch('https://api.macpaw.com/ai/api/v1/chat/completions');
    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toEqual({
      statusCode: 429,
      message: 'Slow down',
      code: 'RATE_LIMITED',
    });
  });

  it('calls getAuthToken on every request (no caching)', async () => {
    const getAuthToken = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce('token-1')
      .mockResolvedValueOnce('token-2');
    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken,
    });

    await customFetch('https://api.macpaw.com/ai/test');
    await customFetch('https://api.macpaw.com/ai/test');

    expect(getAuthToken).toHaveBeenCalledTimes(2);
    const secondCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[1];
    const headers = new Headers(secondCall[1].headers);
    expect(headers.get('Authorization')).toBe('Bearer token-2');
  });

  it('middleware does not see the Authorization header — auth injected after middleware', async () => {
    let headersSeenByMiddleware: Record<string, string> = {};

    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => 'secret-bearer',
      middleware: [
        async (request, next) => {
          headersSeenByMiddleware = { ...request.headers };
          return next(request);
        },
      ],
    });

    await customFetch('https://api.macpaw.com/ai/api/v1/chat/completions', { method: 'POST' });

    // Middleware must not see the Bearer token — logging/telemetry interceptors
    // should be unable to capture credentials.
    const authHeader = Object.keys(headersSeenByMiddleware).find((k) => k.toLowerCase() === 'authorization');
    expect(authHeader).toBeUndefined();

    // The actual fetch must still carry the token.
    const fetchCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const headers = new Headers(fetchCall[1].headers);
    expect(headers.get('Authorization')).toBe('Bearer secret-bearer');
  });

  it('strips placeholder Authorization before middleware on gateway requests', async () => {
    let headersSeenByMiddleware: Record<string, string> = {};

    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => 'secret-bearer',
      middleware: [
        async (request, next) => {
          headersSeenByMiddleware = { ...request.headers };
          return next(request);
        },
      ],
    });

    await customFetch(
      new Request('https://api.macpaw.com/ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ai-gateway-auth-via-fetch,' },
      }),
    );

    const authHeader = Object.keys(headersSeenByMiddleware).find((k) => k.toLowerCase() === 'authorization');
    expect(authHeader).toBeUndefined();

    const fetchCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const headers = new Headers(fetchCall[1].headers);
    expect(headers.get('Authorization')).toBe('Bearer secret-bearer');
  });

  it('smoke: retries on 429 with Retry-After header and succeeds on second attempt', async () => {
    // Verifies Retry-After code path executes (retryAfterSeconds > 0).
    // Timing precision is not asserted — see withRetry unit tests for that.
    (globalThis.fetch as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ statusCode: 429, message: 'Rate limited', code: 'RATE_LIMIT_EXCEEDED' }), {
          status: 429,
          headers: { 'content-type': 'application/json', 'retry-after': '0.001' },
        }),
      )
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));

    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => 'token',
      retry: { maxAttempts: 2, initialDelayMs: 1, maxDelayMs: 1 },
    });

    const response = await customFetch('https://api.macpaw.com/ai/api/v1/chat/completions', { method: 'POST' });
    expect(response.status).toBe(200);
    expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2);
  });

  it('runs provider fetch middleware through the shared request pipeline', async () => {
    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => null,
      middleware: [
        async (request, next) =>
          next({
            ...request,
            headers: {
              ...request.headers,
              'X-Middleware': 'applied',
            },
          }),
      ],
    });

    await customFetch('https://api.macpaw.com/ai/test', { method: 'GET' });

    const fetchCall = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const headers = fetchCall[1].headers as Record<string, string>;
    expect(headers['X-Middleware']).toBe('applied');
  });

  it('retries retryable gateway failures through the shared request pipeline', async () => {
    (globalThis.fetch as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ statusCode: 503, message: 'Unavailable', code: 'SERVICE_UNAVAILABLE' }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));

    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => 'token',
      retry: { maxAttempts: 2, initialDelayMs: 1, maxDelayMs: 1 },
    });

    const response = await customFetch('https://api.macpaw.com/ai/api/v1/chat/completions', { method: 'POST' });
    expect(response.status).toBe(200);
    expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2);
  });

  it('applies timeout through the shared request pipeline', async () => {
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockImplementation(
      (_url: string, init?: RequestInit) =>
        new Promise((resolve, reject) => {
          const signal = init?.signal;
          const id = setTimeout(() => resolve(new Response('ok', { status: 200 })), 5000);
          signal?.addEventListener('abort', () => {
            clearTimeout(id);
            reject(signal.reason);
          });
        }),
    );

    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => 'token',
      timeout: 50,
      retry: false,
    });

    await expect(customFetch('https://api.macpaw.com/ai/test', { method: 'GET' })).rejects.toThrow(/timed out/i);
  });

  it('uses a custom fetch implementation', async () => {
    const customFetchImpl = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    const customFetch = createGatewayFetch({
      baseURL: 'https://api.macpaw.com/ai',
      getAuthToken: async () => 'token',
      fetch: customFetchImpl,
    });

    const response = await customFetch('https://api.macpaw.com/ai/test', { method: 'GET' });

    expect(response.status).toBe(200);
    expect(customFetchImpl).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

// The mocked fetch above accepts any body, so these run the real one against a local server.
describe('createGatewayFetch — request bodies over real fetch', () => {
  const payload = JSON.stringify({ model: 'openai/gpt-5', messages: [] });
  let server: Server;
  let baseURL: string;
  let statuses: number[];
  let received: Array<{ authorization?: string; contentType?: string; body: string }>;

  beforeEach(async () => {
    statuses = [];
    received = [];
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        received.push({
          authorization: req.headers.authorization,
          contentType: req.headers['content-type'],
          body,
        });
        res.writeHead(statuses.shift() ?? 200, { 'content-type': 'application/json' });
        res.end('{}');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/ai`;
  });

  afterEach(async () => {
    // Node 18 does not close idle keep-alive connections on server.close().
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  function makeFetch() {
    return createGatewayFetch({
      baseURL,
      getAuthToken: async (forceRefresh) => (forceRefresh ? 'fresh' : 'stale'),
      retry: { maxAttempts: 2, initialDelayMs: 1, maxDelayMs: 1 },
    });
  }

  function makeRequest() {
    return new Request(`${baseURL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    });
  }

  function makeStreamInit() {
    return { method: 'POST', body: new Blob([payload]).stream(), duplex: 'half' } as RequestInit;
  }

  it('sends the body of a Request', async () => {
    const response = await makeFetch()(makeRequest());

    expect(response.status).toBe(200);
    expect(received).toEqual([{ authorization: 'Bearer stale', contentType: 'application/json', body: payload }]);
  });

  it('sends a Request without a body', async () => {
    const response = await makeFetch()(new Request(`${baseURL}/v1/models`));

    expect(response.status).toBe(200);
    expect(received[0].body).toBe('');
  });

  it('replays the body of a Request after a retryable status', async () => {
    statuses = [503];
    const response = await makeFetch()(makeRequest());

    expect(response.status).toBe(200);
    expect(received.map((r) => r.body)).toEqual([payload, payload]);
  });

  it('replays the body of a Request after a token refresh', async () => {
    statuses = [401];
    const response = await makeFetch()(makeRequest());

    expect(response.status).toBe(200);
    expect(received.map((r) => [r.authorization, r.body])).toEqual([
      ['Bearer stale', payload],
      ['Bearer fresh', payload],
    ]);
  });

  it.each(['init', 'Request'])('stops reading the body of a Request when the %s signal aborts', async (source) => {
    const controller = new AbortController();
    const { signal } = controller;
    const request = new Request(`${baseURL}/v1/chat/completions`, {
      method: 'POST',
      body: new ReadableStream({ start: (stream) => stream.enqueue(new TextEncoder().encode('{')) }), // never closes
      duplex: 'half',
      ...(source === 'Request' ? { signal } : undefined),
    } as RequestInit);

    const response = makeFetch()(request, source === 'init' ? { signal } : undefined);
    setTimeout(() => controller.abort(), 10);

    await expect(response).rejects.toMatchObject({ name: 'AbortError' });
    expect(received).toEqual([]);
  });

  it('sends a ReadableStream passed as init.body', async () => {
    const response = await makeFetch()(`${baseURL}/v1/chat/completions`, makeStreamInit());

    expect(response.status).toBe(200);
    expect(received.map((r) => r.body)).toEqual([payload]);
  });

  it('surfaces the gateway error instead of retrying a consumed ReadableStream', async () => {
    statuses = [503];

    await expect(makeFetch()(`${baseURL}/v1/chat/completions`, makeStreamInit())).rejects.toMatchObject({
      statusCode: 503,
    });
    expect(received).toHaveLength(1);
  });
});
