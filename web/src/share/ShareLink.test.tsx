import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { SLOW_AFTER_MS } from '../app/api.ts';
import { pressEscape, standInForDialogs } from './dialog-stand-in.ts';
import { ShareLink } from './ShareLink.tsx';

const TAB_ID = '0198c1f2-7a10-7c3e-9d55-2f6f8f1f2a01';
const SHARE = `/api/tabs/${TAB_ID}/share`;
// Tokens as the API makes them: 128 random bits in base64url, 22 characters.
const TOKEN = 'q3Vx_0aZb-7Jm2LkT9sRwA';
const NEXT_TOKEN = 'Zk81-hQ_4nXc0PpV6tYdEg';
const ADDRESS = `${location.origin}/s/${TOKEN}`;
// What the shared tab page asks for. The dialog asks it only to learn whether the link still works.
const SHARED = `/api/shared/${TOKEN}`;
const ABOUT = 'Anyone with this link can view and play this one tab. They cannot see the rest of your library.';

// The API is mocked at fetch. Each test says how it answers, by method and path.
type Answer = () => Response | Promise<Response>;
let answers: Record<string, Answer>;
const fetchMock = vi.fn<typeof fetch>(async (input, init) => answers[`${init?.method ?? 'GET'} ${String(input)}`]());

const link = (token: string): Answer => () =>
  new Response(JSON.stringify({ token }), { status: 200, headers: { 'Content-Type': 'application/json' } });
const status = (code: number): Answer => () => new Response(null, { status: code });
const shared: Answer = () =>
  new Response(JSON.stringify({ title: 'Porch Steps', format: 'alphatex', content: 'XHRpdGxlICJQb3JjaCBTdGVwcyI=' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
const problem = (code: number, detail: string): Answer => () =>
  new Response(JSON.stringify({ status: code, detail }), {
    status: code,
    headers: { 'Content-Type': 'application/problem+json' },
  });

const requests = () => fetchMock.mock.calls.map(([input, init]) => `${init?.method ?? 'GET'} ${String(input)}`);
const key = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const keyNames = () =>
  within(screen.getByRole('dialog'))
    .getAllByRole('button')
    .map((button) => button.textContent);

const writeText = vi.fn<(text: string) => Promise<void>>();

/** Everything written to the console during a test, as one text. */
let written: ReturnType<typeof vi.spyOn>[];
const consoleText = () => JSON.stringify(written.flatMap((spy) => spy.mock.calls));

async function openDialog() {
  render(<ShareLink tabId={TAB_ID} />);
  fireEvent.click(key('Share link'));
  await screen.findByText(ADDRESS);
  return screen.getByRole('dialog');
}

beforeEach(() => {
  answers = { [`POST ${SHARE}`]: link(TOKEN), [`DELETE ${SHARE}`]: status(204) };
  vi.stubGlobal('fetch', fetchMock);
  standInForDialogs();
  writeText.mockResolvedValue();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  written = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) => vi.spyOn(console, method));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  Reflect.deleteProperty(navigator, 'clipboard');
  getSelection()?.removeAllRanges();
});

test('nothing is asked of the API until Share link is pressed', () => {
  render(<ShareLink tabId={TAB_ID} />);

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

test('Share link opens a dialog with what sharing means, the link and its keys', async () => {
  const dialog = await openDialog();

  expect(dialog.getAttribute('aria-labelledby')).toBe(screen.getByRole('heading', { name: 'Share link' }).id);
  expect(document.getElementById(dialog.getAttribute('aria-describedby')!)!.textContent).toBe(ABOUT);
  expect(dialog.hasAttribute('open')).toBe(true);
  expect(keyNames()).toEqual(['Copy link', 'Stop sharing', 'Close']);
  // The keyboard is on the key most people came for.
  expect(document.activeElement).toBe(key('Copy link'));

  expect(requests()).toEqual([`POST ${SHARE}`]);
  const [, init] = fetchMock.mock.calls[0];
  expect(new Headers(init?.headers).get('X-Riffbook')).toBe('1');
});

test('until the link arrives the dialog says it is being made and offers only Close', async () => {
  let answer!: (response: Response) => void;
  answers[`POST ${SHARE}`] = () => new Promise((resolve) => (answer = resolve));
  render(<ShareLink tabId={TAB_ID} />);
  fireEvent.click(key('Share link'));

  expect(screen.getByText('Making the link.')).toBeDefined();
  expect(keyNames()).toEqual(['Close']);
  expect(document.activeElement).toBe(key('Close'));

  await act(async () => answer(await link(TOKEN)()));
  expect(screen.getByText(ADDRESS)).toBeDefined();
  expect(screen.queryByText('Making the link.')).toBeNull();
});

test('a slow answer says the server is waking', async () => {
  vi.useFakeTimers();
  let answer!: (response: Response) => void;
  answers[`POST ${SHARE}`] = () => new Promise((resolve) => (answer = resolve));
  render(<ShareLink tabId={TAB_ID} />);
  fireEvent.click(key('Share link'));

  await act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS));
  expect(screen.getByText('Waking the server. This can take about a minute.')).toBeDefined();

  await act(async () => answer(await link(TOKEN)()));
  expect(screen.getByText(ADDRESS)).toBeDefined();
  expect(screen.queryByText(/^Waking the server/)).toBeNull();
});

test('Copy link puts the link on the clipboard and says so', async () => {
  await openDialog();

  fireEvent.click(key('Copy link'));

  expect((await screen.findByRole('status')).textContent).toBe('Link copied.');
  expect(writeText.mock.calls).toEqual([[ADDRESS]]);
  expect(screen.queryByRole('alert')).toBeNull();
});

test('when the browser refuses the copy, the dialog says so and selects the link', async () => {
  writeText.mockRejectedValue(new DOMException('Write permission denied.', 'NotAllowedError'));
  await openDialog();

  fireEvent.click(key('Copy link'));

  expect((await screen.findByRole('alert')).textContent).toBe(
    'Riffbook could not copy the link. It is selected, so you can copy it yourself.',
  );
  expect(getSelection()?.toString()).toBe(ADDRESS);
  expect(screen.queryByText('Link copied.')).toBeNull();
  // The link and every key are still there, and a later copy that works takes the message away.
  expect(keyNames()).toEqual(['Copy link', 'Stop sharing', 'Close']);
  writeText.mockResolvedValue();
  fireEvent.click(key('Copy link'));
  expect((await screen.findByRole('status')).textContent).toBe('Link copied.');
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a browser with no clipboard at all gets the same message', async () => {
  Reflect.deleteProperty(navigator, 'clipboard');
  await openDialog();

  fireEvent.click(key('Copy link'));

  expect((await screen.findByRole('alert')).textContent).toMatch(/^Riffbook could not copy the link\./);
  expect(getSelection()?.toString()).toBe(ADDRESS);
});

test('Stop sharing ends the link, takes it off the dialog and leaves only Close', async () => {
  await openDialog();

  fireEvent.click(key('Stop sharing'));

  expect(await screen.findByText('Sharing has stopped. The link no longer works.')).toBeDefined();
  expect(requests()).toEqual([`POST ${SHARE}`, `DELETE ${SHARE}`]);
  const [, init] = fetchMock.mock.calls[1];
  expect(new Headers(init?.headers).get('X-Riffbook')).toBe('1');
  expect(screen.queryByText(ADDRESS)).toBeNull();
  expect(keyNames()).toEqual(['Close']);
  expect(document.activeElement).toBe(key('Close'));
});

test('while Stop sharing is on its way the keys wait, and Escape does not close the dialog however often it is pressed', async () => {
  let answer!: (response: Response) => void;
  answers[`DELETE ${SHARE}`] = () => new Promise((resolve) => (answer = resolve));
  const dialog = await openDialog();

  fireEvent.click(key('Stop sharing'));

  expect(key('Stopping').disabled).toBe(true);
  expect(key('Copy link').disabled).toBe(true);
  expect(key('Close').disabled).toBe(true);
  for (let press = 0; press < 3; press += 1) {
    act(() => pressEscape(dialog));
    expect(screen.getByRole('dialog')).toBe(dialog);
  }
  // A browser that does not know closedby still asks, and is refused.
  expect(fireEvent(dialog, new Event('cancel', { cancelable: true }))).toBe(false);

  await act(async () => answer(new Response(null, { status: 204 })));
  expect(screen.getByRole('status').textContent).toBe('Sharing has stopped. The link no longer works.');
  act(() => pressEscape(dialog));
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('a failed Stop sharing says the link still works, keeps it and can be tried again', async () => {
  answers[`DELETE ${SHARE}`] = status(500);
  answers[`GET ${SHARED}`] = shared;
  await openDialog();

  fireEvent.click(key('Stop sharing'));

  expect((await screen.findByRole('alert')).textContent).toBe(
    'Riffbook could not stop sharing. The link still works. Try again.',
  );
  expect(screen.getByText(ADDRESS)).toBeDefined();
  expect(screen.queryByText(/^Sharing has stopped/)).toBeNull();
  expect(keyNames()).toEqual(['Copy link', 'Stop sharing', 'Close']);
  expect(key('Stop sharing').disabled).toBe(false);
  expect(document.activeElement).toBe(key('Stop sharing'));

  answers[`DELETE ${SHARE}`] = status(204);
  fireEvent.click(key('Stop sharing'));
  expect(await screen.findByText('Sharing has stopped. The link no longer works.')).toBeDefined();
  expect(screen.queryByRole('alert')).toBeNull();
});

/** Presses Stop sharing where its outcome cannot be known, and checks what the dialog then says and offers. */
async function stopWithUnknownOutcome() {
  await openDialog();
  fireEvent.click(key('Stop sharing'));

  expect((await screen.findByRole('alert')).textContent).toBe(
    'Riffbook could not stop sharing. The link may still work. Try again.',
  );
  expect(screen.queryByText(/^Sharing has stopped/)).toBeNull();
  expect(keyNames()).toEqual(['Stop sharing', 'Close']);
  expect(key('Stop sharing').disabled).toBe(false);
  expect(document.activeElement).toBe(key('Stop sharing'));
}

test('when Stop sharing gets no answer, the dialog says the link may still work and does not offer to copy it', async () => {
  answers[`DELETE ${SHARE}`] = () => Promise.reject(new TypeError('Failed to fetch'));
  await stopWithUnknownOutcome();

  answers[`DELETE ${SHARE}`] = status(204);
  fireEvent.click(key('Stop sharing'));
  expect(await screen.findByText('Sharing has stopped. The link no longer works.')).toBeDefined();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a gateway that answers for the API leaves the outcome of Stop sharing unknown', async () => {
  answers[`DELETE ${SHARE}`] = status(504);
  await stopWithUnknownOutcome();
});

test('Copy link comes back once the API confirms that the link still works', async () => {
  answers[`DELETE ${SHARE}`] = () => Promise.reject(new TypeError('Failed to fetch'));
  await stopWithUnknownOutcome();

  answers[`DELETE ${SHARE}`] = status(500);
  answers[`GET ${SHARED}`] = shared;
  fireEvent.click(key('Stop sharing'));

  expect(await screen.findByText('Riffbook could not stop sharing. The link still works. Try again.')).toBeDefined();
  expect(keyNames()).toEqual(['Copy link', 'Stop sharing', 'Close']);
});

test('a slow Stop sharing says the server is waking', async () => {
  await openDialog();
  vi.useFakeTimers();
  let answer!: (response: Response) => void;
  answers[`DELETE ${SHARE}`] = () => new Promise((resolve) => (answer = resolve));
  fireEvent.click(key('Stop sharing'));
  expect(screen.queryByText(/^Waking the server/)).toBeNull();

  await act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS));
  expect(screen.getByText('Waking the server. This can take about a minute.')).toBeDefined();

  await act(async () => answer(new Response(null, { status: 204 })));
  expect(screen.getByText('Sharing has stopped. The link no longer works.')).toBeDefined();
  expect(screen.queryByText(/^Waking the server/)).toBeNull();
});

test('Stop sharing on a tab that has been deleted counts as stopped, once the link is seen to be gone', async () => {
  answers[`DELETE ${SHARE}`] = problem(404, 'This tab does not exist.');
  answers[`GET ${SHARED}`] = problem(404, 'This link no longer works.');
  await openDialog();

  fireEvent.click(key('Stop sharing'));

  expect(await screen.findByText('Sharing has stopped. The link no longer works.')).toBeDefined();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(requests()).toEqual([`POST ${SHARE}`, `DELETE ${SHARE}`, `GET ${SHARED}`]);
});

test('when the API does not know the tab but the link still works, the dialog says sharing did not stop', async () => {
  // The API answers the same for a tab of another account, signed in to in another browser tab, and leaves its link alone.
  answers[`DELETE ${SHARE}`] = problem(404, 'This tab does not exist.');
  answers[`GET ${SHARED}`] = shared;
  await openDialog();

  fireEvent.click(key('Stop sharing'));

  expect((await screen.findByRole('alert')).textContent).toBe(
    'Riffbook could not stop sharing. The link still works. Try again.',
  );
  expect(screen.queryByText(/^Sharing has stopped/)).toBeNull();
  expect(screen.getByText(ADDRESS)).toBeDefined();
  expect(keyNames()).toEqual(['Copy link', 'Stop sharing', 'Close']);
  expect(document.activeElement).toBe(key('Stop sharing'));
  expect(requests()).toEqual([`POST ${SHARE}`, `DELETE ${SHARE}`, `GET ${SHARED}`]);
});

test('when the API does not know the tab and the link cannot be checked, the dialog says it may still work', async () => {
  answers[`DELETE ${SHARE}`] = problem(404, 'This tab does not exist.');
  answers[`GET ${SHARED}`] = status(500);
  await stopWithUnknownOutcome();
});

test('when Stop sharing fails and the link cannot be checked, the dialog says it may still work', async () => {
  answers[`DELETE ${SHARE}`] = status(500);
  answers[`GET ${SHARED}`] = status(500);
  await stopWithUnknownOutcome();
});

/** A clipboard that takes its time: the copy ends when the test says how. */
function slowClipboard() {
  let end!: { works: () => void; fails: () => void };
  writeText.mockReturnValue(
    new Promise<void>((resolve, reject) => {
      end = { works: resolve, fails: () => reject(new DOMException('Write permission denied.', 'NotAllowedError')) };
    }),
  );
  return end;
}

test('a copy that ends after Stop sharing failed leaves the warning that the link still works', async () => {
  const copy = slowClipboard();
  answers[`DELETE ${SHARE}`] = status(500);
  answers[`GET ${SHARED}`] = shared;
  await openDialog();

  fireEvent.click(key('Copy link'));
  fireEvent.click(key('Stop sharing'));
  const warning = 'Riffbook could not stop sharing. The link still works. Try again.';
  expect((await screen.findByRole('alert')).textContent).toBe(warning);

  await act(async () => copy.works());
  expect(screen.getByRole('alert').textContent).toBe(warning);
  expect(screen.queryByText('Link copied.')).toBeNull();
});

test('a copy that is refused after Stop sharing failed leaves that warning too', async () => {
  const copy = slowClipboard();
  answers[`DELETE ${SHARE}`] = status(500);
  answers[`GET ${SHARED}`] = shared;
  await openDialog();

  fireEvent.click(key('Copy link'));
  fireEvent.click(key('Stop sharing'));
  const warning = 'Riffbook could not stop sharing. The link still works. Try again.';
  expect((await screen.findByRole('alert')).textContent).toBe(warning);

  await act(async () => copy.fails());
  expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([warning]);
});

test('a copy that ends after sharing stopped does not say the link was copied', async () => {
  const copy = slowClipboard();
  await openDialog();

  fireEvent.click(key('Copy link'));
  fireEvent.click(key('Stop sharing'));
  await screen.findByText('Sharing has stopped. The link no longer works.');

  await act(async () => copy.works());
  expect(screen.getAllByRole('status').map((status) => status.textContent)).toEqual([
    'Sharing has stopped. The link no longer works.',
  ]);
});

test('of two copies, only the later one is reported', async () => {
  const first = slowClipboard();
  await openDialog();
  fireEvent.click(key('Copy link'));
  writeText.mockResolvedValue();
  fireEvent.click(key('Copy link'));
  expect((await screen.findByRole('status')).textContent).toBe('Link copied.');

  await act(async () => first.fails());
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('Link copied.');
});

test('sharing again after Stop sharing shows the new link', async () => {
  const dialog = await openDialog();
  fireEvent.click(key('Stop sharing'));
  await screen.findByText(/^Sharing has stopped/);
  fireEvent.click(key('Close'));
  expect(dialog.isConnected).toBe(false);

  answers[`POST ${SHARE}`] = link(NEXT_TOKEN);
  fireEvent.click(key('Share link'));

  expect(await screen.findByText(`${location.origin}/s/${NEXT_TOKEN}`)).toBeDefined();
  expect(screen.queryByText(ADDRESS)).toBeNull();
  expect(screen.queryByText(/^Sharing has stopped/)).toBeNull();
});

test('Close and Escape close the dialog and return the keyboard to the Share link key', async () => {
  await openDialog();
  fireEvent.click(key('Close'));

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(key('Share link'));

  // Opening it again asks the API again, which answers with the same link.
  fireEvent.click(key('Share link'));
  const again = await screen.findByRole('dialog');
  await screen.findByText(ADDRESS);
  expect(requests()).toEqual([`POST ${SHARE}`, `POST ${SHARE}`]);
  act(() => pressEscape(again));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(key('Share link'));
});

test('a link that cannot be made says so, with Try again', async () => {
  answers[`POST ${SHARE}`] = status(500);
  render(<ShareLink tabId={TAB_ID} />);
  fireEvent.click(key('Share link'));

  expect((await screen.findByRole('alert')).textContent).toBe('Riffbook could not make the link. Try again.');
  expect(keyNames()).toEqual(['Try again', 'Close']);
  expect(document.activeElement).toBe(key('Try again'));

  answers[`POST ${SHARE}`] = link(TOKEN);
  fireEvent.click(key('Try again'));
  expect(await screen.findByText(ADDRESS)).toBeDefined();
  expect(screen.queryByRole('alert')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(key('Copy link')));
});

test('the reason the API gives for refusing is shown as it is', async () => {
  answers[`POST ${SHARE}`] = problem(404, 'This tab does not exist.');
  render(<ShareLink tabId={TAB_ID} />);
  fireEvent.click(key('Share link'));

  expect((await screen.findByRole('alert')).textContent).toBe('This tab does not exist.');
});

test('an answer without a link counts as a failure', async () => {
  answers[`POST ${SHARE}`] = () =>
    new Response(JSON.stringify({ token: '' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  render(<ShareLink tabId={TAB_ID} />);
  fireEvent.click(key('Share link'));

  expect((await screen.findByRole('alert')).textContent).toBe('Riffbook could not make the link. Try again.');
  expect(screen.queryByText(/\/s\//)).toBeNull();
});

test('the link never reaches the console, whatever goes wrong', async () => {
  writeText.mockRejectedValue(new DOMException('Write permission denied.', 'NotAllowedError'));
  answers[`DELETE ${SHARE}`] = status(500);
  answers[`GET ${SHARED}`] = shared;
  await openDialog();
  fireEvent.click(key('Copy link'));
  await screen.findByText(/^Riffbook could not copy the link\./);
  fireEvent.click(key('Stop sharing'));
  await screen.findByText(/^Riffbook could not stop sharing\./);

  expect(consoleText()).not.toContain(TOKEN);
});
