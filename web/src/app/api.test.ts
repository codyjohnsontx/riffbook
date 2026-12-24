import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  api,
  ApiError,
  GIVE_UP_AFTER_MS,
  isServerWaking,
  onUnauthorized,
  RETRY_EVERY_MS,
  ServerUnreachableError,
  SLOW_AFTER_MS,
  upload,
} from './api.ts';
import type { UploadOptions } from './api.ts';
import { FakeXhr } from '../fake-xhr.ts';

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

function startUpload(options: UploadOptions = {}) {
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  FakeXhr.reset();
  const file = new File(['notes'], 'scale.gp5');
  const outcome = upload('/api/tabs', file, options).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  return { file, request: FakeXhr.sent[0], outcome };
}

test('an upload posts the file as multipart with the CSRF header and returns the JSON answer', async () => {
  const { file, request, outcome } = startUpload();

  expect(request.method).toBe('POST');
  expect(request.path).toBe('/api/tabs');
  expect(request.headers.get('X-Riffbook')).toBe('1');
  expect(request.headers.has('Content-Type')).toBe(false);
  expect(request.file.name).toBe('scale.gp5');
  expect(request.file.size).toBe(file.size);

  request.answer(201, { tab: { id: '1' }, audioRemoved: false });
  expect(await outcome).toEqual({ value: { tab: { id: '1' }, audioRemoved: false } });
});

test('an upload reports how much of the file has been sent', () => {
  const onProgress = vi.fn();
  const { request } = startUpload({ onProgress });

  request.progress(512, 2048);
  request.progress(2048, 2048);

  expect(onProgress.mock.calls).toEqual([
    [512, 2048],
    [2048, 2048],
  ]);
});

test('a refused upload rejects with the status and the reason the API gave', async () => {
  const { request, outcome } = startUpload();

  request.answer(422, { status: 422, detail: 'The file has no music in it.' });

  const { error } = (await outcome) as { error: ApiError };
  expect(error).toBeInstanceOf(ApiError);
  expect(error.status).toBe(422);
  expect(error.detail).toBe('The file has no music in it.');
});

test('a 401 on an upload tells the unauthorized listeners', async () => {
  const listener = vi.fn();
  const unsubscribe = onUnauthorized(listener);
  const { request, outcome } = startUpload();

  request.answer(401);

  expect(((await outcome) as { error: ApiError }).error.status).toBe(401);
  expect(listener).toHaveBeenCalledTimes(1);
  unsubscribe();
});

test('an upload is sent once: a dropped connection or a server that is not ready is unreachable', async () => {
  const dropped = startUpload();
  dropped.request.fail();
  expect(((await dropped.outcome) as { error: unknown }).error).toBeInstanceOf(ServerUnreachableError);

  const notReady = startUpload();
  notReady.request.answer(503);
  expect(((await notReady.outcome) as { error: unknown }).error).toBeInstanceOf(ServerUnreachableError);
  expect(FakeXhr.sent).toHaveLength(1);
});

test('a good status without a JSON answer is not taken for a saved file', async () => {
  const { request, outcome } = startUpload();

  request.answer(200);

  expect(((await outcome) as { error: unknown }).error).toBeInstanceOf(ServerUnreachableError);
});

test('aborting an upload stops the request and rejects with the reason', async () => {
  const controller = new AbortController();
  const { request, outcome } = startUpload({ signal: controller.signal });
  const stopped = vi.spyOn(request, 'abort');

  controller.abort(new Error('left the screen'));

  expect(stopped).toHaveBeenCalledTimes(1);
  expect(await outcome).toEqual({ error: new Error('left the screen') });
});

test('an upload with an already aborted signal sends nothing', async () => {
  const controller = new AbortController();
  controller.abort(new Error('left the screen'));
  const { request, outcome } = startUpload({ signal: controller.signal });

  expect(request).toBeUndefined();
  expect(await outcome).toEqual({ error: new Error('left the screen') });
});

test('an upload that stalls after the last byte gives up with ServerUnreachableError', async () => {
  const { request, outcome } = startUpload();
  const stopped = vi.spyOn(request, 'abort');

  request.progress(2048, 2048);
  await vi.advanceTimersByTimeAsync(GIVE_UP_AFTER_MS);

  expect(stopped).toHaveBeenCalledTimes(1);
  expect(((await outcome) as { error: unknown }).error).toBeInstanceOf(ServerUnreachableError);
});

test('a slow upload that keeps moving is not cut off, and leaves no timer behind', async () => {
  const { request, outcome } = startUpload();
  const stopped = vi.spyOn(request, 'abort');

  for (const sent of [512, 1024, 1536, 2048]) {
    await vi.advanceTimersByTimeAsync(GIVE_UP_AFTER_MS - 1);
    request.progress(sent, 2048);
  }
  request.answer(201, { tab: { id: '1' } });

  expect(await outcome).toEqual({ value: { tab: { id: '1' } } });
  expect(stopped).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
