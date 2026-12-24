import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  api,
  ApiError,
  apiFile,
  GIVE_UP_AFTER_MS,
  isServerWaking,
  onUnauthorized,
  RETRY_EVERY_MS,
  ServerUnreachableError,
  SLOW_AFTER_MS,
} from './api.ts';

const fetchMock = vi.fn<typeof fetch>();

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function sentHeaders(call = 0) {
  return new Headers(fetchMock.mock.calls[call][1]?.headers);
}

/** Answers with headers and half a JSON body, which then hangs until the request is aborted. */
const hangingBody: typeof fetch = async (_input, init) =>
  new Response(
    new ReadableStream({
      start(stream) {
        stream.enqueue(new TextEncoder().encode('{"email":'));
        init?.signal?.addEventListener('abort', () => stream.error(new DOMException('Aborted', 'AbortError')));
      },
    }),
    { headers: { 'Content-Type': 'application/json' } },
  );

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

test('a GET sends the session cookie and no CSRF header, and returns the JSON answer', async () => {
  fetchMock.mockResolvedValue(json(200, { email: 'player@example.com' }));

  await expect(api('/api/me')).resolves.toEqual({ email: 'player@example.com' });

  expect(fetchMock).toHaveBeenCalledWith('/api/me', expect.objectContaining({ method: 'GET', credentials: 'same-origin' }));
  expect(sentHeaders().has('X-Riffbook')).toBe(false);
});

test('a state-changing request carries the X-Riffbook header and a JSON body', async () => {
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

  await expect(api('/api/tabs/1', { method: 'PATCH', body: { title: 'Scale' } })).resolves.toBeUndefined();

  const init = fetchMock.mock.calls[0][1];
  expect(init?.method).toBe('PATCH');
  expect(init?.body).toBe('{"title":"Scale"}');
  expect(sentHeaders().get('X-Riffbook')).toBe('1');
  expect(sentHeaders().get('Content-Type')).toBe('application/json');
});

test('a FormData body is sent as it is, so the browser sets the multipart type', async () => {
  fetchMock.mockResolvedValue(json(201, { id: '1' }));
  const form = new FormData();
  form.append('file', new Blob(['x']), 'scale.gp');

  await api('/api/tabs', { method: 'POST', body: form });

  expect(fetchMock.mock.calls[0][1]?.body).toBe(form);
  expect(sentHeaders().has('Content-Type')).toBe(false);
  expect(sentHeaders().get('X-Riffbook')).toBe('1');
});

test('an error status rejects with ApiError', async () => {
  fetchMock.mockResolvedValue(json(404, { title: 'Not Found' }));

  const error = await api('/api/tabs/missing').catch((e: unknown) => e);

  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).status).toBe(404);
});

test('a 401 tells the unauthorized listeners until they unsubscribe', async () => {
  fetchMock.mockImplementation(async () => new Response(null, { status: 401 }));
  const listener = vi.fn();
  const unsubscribe = onUnauthorized(listener);

  await expect(api('/api/tabs')).rejects.toBeInstanceOf(ApiError);
  expect(listener).toHaveBeenCalledTimes(1);

  unsubscribe();
  await expect(api('/api/tabs')).rejects.toBeInstanceOf(ApiError);
  expect(listener).toHaveBeenCalledTimes(1);
});

test('a GET is retried while the gateway says the server is not ready', async () => {
  fetchMock
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce(json(200, []));

  const answer = api('/api/tabs');
  await vi.advanceTimersByTimeAsync(0);
  expect(isServerWaking()).toBe(true);
  await vi.advanceTimersByTimeAsync(RETRY_EVERY_MS * 2);

  await expect(answer).resolves.toEqual([]);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(isServerWaking()).toBe(false);
});

test('a GET gives up with ServerUnreachableError when the server never wakes', async () => {
  fetchMock.mockImplementation(async () => new Response(null, { status: 502 }));

  const outcome = api('/api/tabs').catch((e: unknown) => e);
  await vi.advanceTimersByTimeAsync(GIVE_UP_AFTER_MS);

  expect(await outcome).toBeInstanceOf(ServerUnreachableError);
  expect(isServerWaking()).toBe(false);
  const calls = fetchMock.mock.calls.length;
  await vi.advanceTimersByTimeAsync(RETRY_EVERY_MS * 2);
  expect(fetchMock).toHaveBeenCalledTimes(calls);
});

test('a state-changing request is sent once, never retried', async () => {
  fetchMock.mockResolvedValue(new Response(null, { status: 503 }));

  await expect(api('/api/auth/logout', { method: 'POST' })).rejects.toBeInstanceOf(ServerUnreachableError);

  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('a slow request marks the server as waking until it is answered', async () => {
  let answer!: (response: Response) => void;
  fetchMock.mockReturnValue(new Promise((resolve) => (answer = resolve)));

  const pending = api('/api/me');
  await vi.advanceTimersByTimeAsync(SLOW_AFTER_MS - 1);
  expect(isServerWaking()).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(isServerWaking()).toBe(true);

  answer(json(200, { email: 'player@example.com' }));
  await pending;
  expect(isServerWaking()).toBe(false);
});

test('aborting stops the retries and rejects with the abort reason', async () => {
  fetchMock.mockImplementation(async () => new Response(null, { status: 503 }));
  const controller = new AbortController();

  const outcome = api('/api/tabs', { signal: controller.signal }).catch((e: unknown) => e);
  await vi.advanceTimersByTimeAsync(0);
  controller.abort();

  expect(await outcome).toBe(controller.signal.reason);
  expect(isServerWaking()).toBe(false);
  await vi.advanceTimersByTimeAsync(RETRY_EVERY_MS * 2);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('a connection lost while the body arrives rejects with ServerUnreachableError', async () => {
  const body = new ReadableStream({
    start(stream) {
      stream.error(new TypeError('network error'));
    },
  });
  fetchMock.mockResolvedValue(new Response(body, { headers: { 'Content-Type': 'application/json' } }));

  await expect(api('/api/me')).rejects.toBeInstanceOf(ServerUnreachableError);
});

test('a body that never finishes gives up with ServerUnreachableError', async () => {
  fetchMock.mockImplementation(hangingBody);

  const outcome = api('/api/me').catch((e: unknown) => e);
  await vi.advanceTimersByTimeAsync(GIVE_UP_AFTER_MS);

  expect(await outcome).toBeInstanceOf(ServerUnreachableError);
  expect(isServerWaking()).toBe(false);
});

test('aborting while the body arrives rejects with the abort reason', async () => {
  fetchMock.mockImplementation(hangingBody);
  const controller = new AbortController();

  const outcome = api('/api/me', { signal: controller.signal }).catch((e: unknown) => e);
  await vi.advanceTimersByTimeAsync(0);
  controller.abort();

  expect(await outcome).toBe(controller.signal.reason);
});

test('a tab file comes back as its bytes and the format the API names', async () => {
  fetchMock.mockResolvedValue(
    new Response(new Uint8Array([70, 73, 76, 69]), {
      headers: { 'Content-Type': 'application/octet-stream', 'X-Tab-Format': 'gp5' },
    }),
  );

  await expect(apiFile('/api/tabs/1/content')).resolves.toEqual({ bytes: new Uint8Array([70, 73, 76, 69]), format: 'gp5' });

  expect(fetchMock).toHaveBeenCalledWith(
    '/api/tabs/1/content',
    expect.objectContaining({ method: 'GET', credentials: 'same-origin' }),
  );
  expect(sentHeaders().get('Accept')).toBe('application/octet-stream');
});

test('a tab file with no format header has a null format', async () => {
  fetchMock.mockResolvedValue(new Response(new Uint8Array([1])));

  await expect(apiFile('/api/tabs/1/content')).resolves.toEqual({ bytes: new Uint8Array([1]), format: null });
});

test('a tab file that is missing rejects with ApiError, and a 401 tells the session', async () => {
  const listener = vi.fn();
  const unsubscribe = onUnauthorized(listener);

  fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
  await expect(apiFile('/api/tabs/1/content')).rejects.toMatchObject({ name: 'ApiError', status: 404 });
  expect(listener).not.toHaveBeenCalled();

  fetchMock.mockResolvedValue(new Response(null, { status: 401 }));
  await expect(apiFile('/api/tabs/1/content')).rejects.toBeInstanceOf(ApiError);
  expect(listener).toHaveBeenCalledTimes(1);
  unsubscribe();
});

test('a tab file is waited for while the server wakes', async () => {
  fetchMock
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(new Uint8Array([9]), { headers: { 'X-Tab-Format': 'gp' } }));

  const answer = apiFile('/api/tabs/1/content');
  await vi.advanceTimersByTimeAsync(RETRY_EVERY_MS);

  await expect(answer).resolves.toEqual({ bytes: new Uint8Array([9]), format: 'gp' });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test('an error status carries the reason the API gave', async () => {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ status: 400, detail: 'The title cannot be empty.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/problem+json' },
    }),
  );

  const error = await api('/api/tabs/1', { method: 'PATCH', body: { title: ' ' } }).catch((e: unknown) => e);

  expect((error as ApiError).status).toBe(400);
  expect((error as ApiError).detail).toBe('The title cannot be empty.');
});

test('an error status without a reason has no detail', async () => {
  fetchMock.mockResolvedValue(new Response('<html>', { status: 500, headers: { 'Content-Type': 'text/html' } }));

  const error = await api('/api/tabs').catch((e: unknown) => e);

  expect((error as ApiError).status).toBe(500);
  expect((error as ApiError).detail).toBeUndefined();
});

test('a request with its own limit runs past the usual one, without marking the server as waking', async () => {
  let signal!: AbortSignal;
  fetchMock.mockImplementation(
    (_input, init) =>
      new Promise((_resolve, reject) => {
        signal = init!.signal!;
        signal.addEventListener('abort', () => reject(signal.reason));
      }),
  );

  const outcome = api('/api/tabs', { method: 'POST', giveUpAfterMs: 300_000 }).catch((e: unknown) => e);
  await vi.advanceTimersByTimeAsync(299_999);
  expect(signal.aborted).toBe(false);
  expect(isServerWaking()).toBe(false);

  await vi.advanceTimersByTimeAsync(1);
  expect(await outcome).toBeInstanceOf(ServerUnreachableError);
});
