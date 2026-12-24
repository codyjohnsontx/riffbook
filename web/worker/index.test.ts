// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { unstable_startWorker as startWorker } from 'wrangler';

// Runs the Worker with its real settings in Cloudflare's own runtime on this computer, in front
// of a stand-in API that records what reaches it. Wrangler's newer createTestHarness does not fit:
// it follows redirects for the Worker, so it cannot show that the Worker passes them on.

type Received = { method?: string; url?: string; headers: IncomingHttpHeaders; body: Buffer };

const web = fileURLToPath(new URL('..', import.meta.url));
let received: Received[] = [];
let api: Server;
let assets: string;
let worker: Awaited<ReturnType<typeof startWorker>>;

beforeAll(async () => {
  // Otherwise Wrangler asks Cloudflare for a sample of request.cf, which the Worker does not use.
  process.env.CLOUDFLARE_CF_FETCH_ENABLED = 'false';
  process.env.WRANGLER_SEND_METRICS = 'false';

  api = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      chunks.push(chunk as Buffer);
    }
    const { method, url, headers } = request;
    received.push({ method, url, headers, body: Buffer.concat(chunks) });

    if (url === '/api/auth/login') {
      response.writeHead(302, {
        Location: 'https://accounts.google.com/o/oauth2/v2/auth?state=a%2Fb',
        'Set-Cookie': ['first=1; path=/; secure; samesite=lax; httponly', 'second=2; path=/; secure'],
      });
    } else {
      response.writeHead(url === '/api/missing' ? 404 : 200, { 'X-Tab-Format': 'gp5' });
      response.write(Buffer.from([0, 255, 1]));
    }
    response.end();
  });
  await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));

  // A stand-in for dist/, so the tests do not need a build first.
  assets = await mkdtemp(join(tmpdir(), 'riffbook-assets-'));
  await writeFile(join(assets, 'index.html'), 'the app');
  await writeFile(join(assets, 'icon.svg'), '<svg/>');

  worker = await startWorker({
    config: join(web, 'wrangler.jsonc'),
    assets,
    bindings: {
      API_ORIGIN: { type: 'plain_text', value: `http://127.0.0.1:${(api.address() as AddressInfo).port}` },
    },
    dev: { server: { hostname: '127.0.0.1', port: 0 }, inspector: false, watch: false, persist: false, logLevel: 'error' },
  });
  await worker.ready;
}, 60_000);

afterAll(async () => {
  await worker.dispose();
  api.close();
  await rm(assets, { recursive: true });
});

function send(path: string, init?: Parameters<typeof worker.fetch>[1]) {
  received = [];
  return worker.fetch(`https://riffbook.example${path}`, { redirect: 'manual', ...init });
}

test('a request reaches the API with its method, query, headers, cookies and body', async () => {
  const body = Buffer.alloc(3_000_000, 'tab\0\xff', 'latin1');
  const response = await send('/api/tabs/a%2Fb/content?kind=current&x=%20', {
    method: 'PUT',
    headers: { Cookie: 'Riffbook=session; other=1', 'X-Riffbook': '1', 'Content-Type': 'application/x-test' },
    body,
  });

  expect(response.status).toBe(200);
  expect(response.headers.get('X-Tab-Format')).toBe('gp5');
  expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([0, 255, 1]);
  expect(received).toHaveLength(1);
  expect(received[0]).toMatchObject({
    method: 'PUT',
    url: '/api/tabs/a%2Fb/content?kind=current&x=%20',
    headers: { cookie: 'Riffbook=session; other=1', 'x-riffbook': '1', 'content-type': 'application/x-test' },
  });
  expect(received[0].body.equals(body)).toBe(true);
});

test.each(['GET', 'POST', 'PATCH', 'DELETE'])('%s without a body keeps its method', async (method) => {
  await send('/api/tabs', { method });
  expect(received.map((request) => request.method)).toEqual([method]);
});

test('a redirect and its cookies go to the browser unchanged', async () => {
  const response = await send('/api/auth/login');

  expect(response.status).toBe(302);
  expect(response.headers.get('Location')).toBe('https://accounts.google.com/o/oauth2/v2/auth?state=a%2Fb');
  expect(response.headers.getSetCookie()).toEqual([
    'first=1; path=/; secure; samesite=lax; httponly',
    'second=2; path=/; secure',
  ]);
});

test('the API is told the address the browser used, whatever the browser claims', async () => {
  await send('/api/me', { headers: { 'X-Riffbook-Host': 'other.example' } });
  expect(received[0].headers['x-riffbook-host']).toBe('riffbook.example');
});

test('an error from the API is passed on, not replaced by the app', async () => {
  const response = await send('/api/missing', { headers: { 'Sec-Fetch-Mode': 'navigate' } });
  expect(response.status).toBe(404);
});

test.each([
  ['/', 'the app'],
  ['/s/some-link', 'the app'],
  ['/apis', 'the app'],
  ['/icon.svg', '<svg/>'],
])('%s is served without the API', async (path, content) => {
  const response = await send(path);
  expect(response.status).toBe(200);
  expect(await response.text()).toBe(content);
  expect(received).toEqual([]);
});
