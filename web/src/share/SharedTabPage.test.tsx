import * as alphaTab from '@coderline/alphatab';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import page from '../../index.html?raw';
import { GIVE_UP_AFTER_MS, RETRY_EVERY_MS, SLOW_AFTER_MS } from '../app/api.ts';
import appStyles from '../app/App.css?raw';
import { App } from '../app/App.tsx';
import tokens from '../look/tokens.css?raw';
import { readScore } from '../player/engine.ts';
import type { Sheet, SheetEvents } from '../player/engine.ts';
import porchSteps from '../player/fixtures/porch-steps.alphatex?raw';
import playerStyles from '../player/player.css?raw';
import { applyLayout } from '../test-layout.ts';
import shareStyles from './share.css?raw';

alphaTab.Logger.logLevel = alphaTab.LogLevel.None;

// alphaTab cannot draw in the test environment, so the sheet is a stand-in
// that records what it was asked for. Reading the file is alphaTab's own.
const sheet = {
  showTrack: vi.fn<Sheet['showTrack']>(),
  barRect: vi.fn<Sheet['barRect']>((bar) => ({ x: (bar % 4) * 100, y: Math.floor(bar / 4) * 80, width: 100, height: 80 })),
  barAt: vi.fn<Sheet['barAt']>((x, y) => Math.floor(y / 80) * 4 + Math.floor(x / 100)),
  play: vi.fn<Sheet['play']>(),
  pause: vi.fn<Sheet['pause']>(),
  seekBar: vi.fn<Sheet['seekBar']>(),
  restart: vi.fn<Sheet['restart']>(),
  loadSound: vi.fn<Sheet['loadSound']>(),
  destroy: vi.fn<Sheet['destroy']>(),
};
const createSheet = vi.hoisted(() => vi.fn());
vi.mock('../player/engine.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../player/engine.ts')>()),
  createSheet,
}));

// A token as the API makes them: 128 random bits in base64url, 22 characters.
const TOKEN = 'q3Vx_0aZb-7Jm2LkT9sRwA';
const SHARED = `/api/shared/${TOKEN}`;

type Answer = () => Response | Promise<Response>;
let answers: Record<string, Answer>;
const fetchMock = vi.fn<typeof fetch>(async (input) => answers[String(input)]());

const json = (body: unknown): Answer => () =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const status = (code: number): Answer => () => new Response(null, { status: code });
/** The API's answer to a token that is unknown, malformed or no longer shared. */
const noLongerWorks: Answer = () =>
  new Response(JSON.stringify({ status: 404, detail: 'This link no longer works.' }), {
    status: 404,
    headers: { 'Content-Type': 'application/problem+json' },
  });

function base64(bytes: Uint8Array) {
  let binary = '';
  bytes.forEach((byte) => (binary += String.fromCharCode(byte)));
  return btoa(binary);
}
const text = (alphaTex: string) => new TextEncoder().encode(alphaTex);

/** What GET /api/shared/{token} sends: the title, the format and the file in base64, and nothing else. */
const porchShared = { title: 'Porch Steps', format: 'alphatex', content: base64(text(porchSteps)) };

const requests = () => fetchMock.mock.calls.map(([input, init]) => `${init?.method ?? 'GET'} ${String(input)}`);
const key = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const player = () => createSheet.mock.calls.at(-1)![4] as SheetEvents;

function openLink(address = `/s/${TOKEN}`) {
  render(
    <MemoryRouter initialEntries={[address]}>
      <App />
    </MemoryRouter>,
  );
}

/** The tab is on the page once its name shows and its sheet has been asked for, which follows a moment later. */
async function tabOpened(title: string) {
  await screen.findByRole('heading', { name: title });
  await waitFor(() => expect(createSheet).toHaveBeenCalledTimes(1));
}

async function openPorchSteps() {
  answers[SHARED] = json(porchShared);
  openLink();
  await tabOpened('Porch Steps');
}

let written: ReturnType<typeof vi.spyOn>[];
const consoleText = () => JSON.stringify(written.flatMap((spy) => spy.mock.calls));

// The page fetches the playing screen, and alphaTab with it. Fetching it once
// up front keeps that slow first load out of the timed waits.
beforeAll(async () => {
  await import('../player/TabView.tsx');
}, 60_000);

beforeEach(() => {
  // Nothing but the shared tab is answered: a request for anything else fails the test that made it.
  answers = {};
  vi.stubGlobal('fetch', fetchMock);
  createSheet.mockImplementation((...args: unknown[]) => {
    queueMicrotask((args[4] as SheetEvents).onDrawn);
    return sheet;
  });
  Element.prototype.scrollTo = vi.fn();
  written = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) => vi.spyOn(console, method));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

test('a share link opens the tab for a visitor who is not signed in, asking the API for that tab only', async () => {
  await openPorchSteps();

  expect(requests()).toEqual([`GET ${SHARED}`]);
  expect(screen.getByRole('heading', { name: 'Riffbook' })).toBeDefined();
  expect(screen.getByText('Bar 1 of 8')).toBeDefined();
  expect(screen.getByRole('region', { name: 'Notes' })).toBeDefined();
  expect(createSheet).toHaveBeenCalledTimes(1);
  expect(createSheet.mock.calls[0][1].title).toBe('Porch Steps');
  expect(screen.queryByRole('alert')).toBeNull();
});

test('the page is the tab and the keys that play it: no library, no account, nothing that edits or shares', async () => {
  await openPorchSteps();

  const names = (keys: HTMLElement[]) => keys.map((button) => button.getAttribute('aria-label') ?? button.textContent);
  expect(names(screen.getAllByRole('button'))).toEqual([
    'Play',
    'Restart',
    'Prev bar',
    'Next bar',
    'Auto-scroll',
    'Notes',
    'Sheet',
  ]);
  expect(names(within(screen.getByRole('group', { name: 'Transport' })).getAllByRole('button'))).toEqual([
    'Play',
    'Restart',
    'Prev bar',
    'Next bar',
  ]);
  // The track picker is the one other control, and Sign in the one link.
  expect(screen.getAllByRole('combobox').map((list) => list.getAttribute('id'))).toEqual([
    screen.getByLabelText('Track').getAttribute('id'),
  ]);
  expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual(['Sign in']);
  expect(screen.queryByRole('complementary')).toBeNull();
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByText('Sign out')).toBeNull();
});

test('the keys play the shared tab, and playing it saves nothing', async () => {
  await openPorchSteps();
  act(() => player().onSound({ status: 'ready' }));

  fireEvent.click(key('Play'));
  expect(sheet.play).toHaveBeenCalledTimes(1);
  act(() => {
    player().onPlaying(true);
    player().onPosition(2, 0, false);
  });
  expect(key('Pause')).toBeDefined();
  expect(screen.getByText('Bar 3 of 8')).toBeDefined();

  fireEvent.click(key('Next bar'));
  expect(sheet.seekBar).toHaveBeenLastCalledWith(3);

  // Last played belongs to the owner's library. Nothing was sent after the tab was loaded.
  expect(requests()).toEqual([`GET ${SHARED}`]);
});

test.each([
  [390, 844],
  // A phone held sideways: the notes and the sheet do not fit a window as low as the screen.
  [844, 390],
  [932, 430],
])('on a %i by %i screen the shared tab’s window is at least 460 pixels high, and the page scrolls', async (width, height) => {
  await openPorchSteps();
  applyLayout(tokens + appStyles + playerStyles + shareStyles, width, height);

  expect(getComputedStyle(document.querySelector('.player-window')!).flexBasis).toBe('460px');
  expect(getComputedStyle(document.querySelector('.frame')!).height).toBe('auto');
});

test('on a 1440 by 900 screen the shared tab fits the screen, in the three rows the open tab has in the app', async () => {
  await openPorchSteps();
  applyLayout(tokens + appStyles + playerStyles + shareStyles, 1440, 900);

  expect(getComputedStyle(document.querySelector('.frame')!).height).not.toBe('auto');
  expect(getComputedStyle(document.querySelector('.shared-stage')!).display).toBe('grid');
  expect(getComputedStyle(document.querySelector('.player-window')!).minHeight).toBe('0px');
});

test('a Guitar Pro file arrives whole through the base64 of the answer', async () => {
  const score = readScore(text(porchSteps), 'alphatex');
  const bytes = new alphaTab.exporter.Gp7Exporter().export(score, new alphaTab.Settings());
  answers[SHARED] = json({ title: 'Porch Steps GP', format: 'gp', content: base64(bytes) });
  openLink();

  await tabOpened('Porch Steps GP');
  expect(screen.getByText('Bar 1 of 8')).toBeDefined();
  expect(createSheet.mock.calls[0][1].tracks).toHaveLength(score.tracks.length);
});

test('Sign in leads to the sign-in screen, which is when the session is first asked for', async () => {
  await openPorchSteps();
  const link = screen.getByRole('link', { name: 'Sign in' });
  expect(link.getAttribute('href')).toBe('/sign-in');

  answers['/api/me'] = status(401);
  fireEvent.click(link);

  expect(await screen.findByRole('link', { name: 'Sign in with Google' })).toBeDefined();
  expect(requests()).toEqual([`GET ${SHARED}`, 'GET /api/me']);
  expect(screen.queryByRole('heading', { name: 'Porch Steps' })).toBeNull();
});

test('an unknown link says it no longer works, and still offers to sign in', async () => {
  answers[SHARED] = status(404);
  openLink();

  expect((await screen.findByRole('alert')).textContent).toBe('This link no longer works.');
  expect(screen.getByRole('heading', { name: 'Riffbook' })).toBeDefined();
  expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/sign-in');
  expect(screen.queryByRole('button')).toBeNull();
  expect(createSheet).not.toHaveBeenCalled();
  expect(requests()).toEqual([`GET ${SHARED}`]);
});

test('a link whose owner stopped sharing says it no longer works, the next time it is opened', async () => {
  await openPorchSteps();
  // The page is opened again, as on a reload, after Stop sharing.
  cleanup();
  answers[SHARED] = noLongerWorks;
  openLink();

  expect((await screen.findByRole('alert')).textContent).toBe('This link no longer works.');
  expect(screen.queryByRole('heading', { name: 'Porch Steps' })).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

test('the token goes to the API as it is in the address, and nowhere else', async () => {
  answers['/api/shared/not%20a%2Ftoken'] = noLongerWorks;
  openLink('/s/not%20a%2Ftoken');

  expect((await screen.findByRole('alert')).textContent).toBe('This link no longer works.');
  expect(requests()).toEqual(['GET /api/shared/not%20a%2Ftoken']);
});

test('a slow first answer says the server is waking, until the tab arrives', async () => {
  vi.useFakeTimers();
  let answer!: (response: Response) => void;
  answers[SHARED] = () => new Promise((resolve) => (answer = resolve));
  openLink();

  expect(screen.getByRole('main').getAttribute('aria-busy')).toBe('true');
  expect(screen.getByText('Opening the shared tab.')).toBeDefined();
  await act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS - 1));
  expect(screen.getByRole('status').textContent).toBe('');
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(screen.getByRole('status').textContent).toBe('Waking the server. This can take about a minute.');

  await act(async () => answer(await json(porchShared)()));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByRole('heading', { name: 'Porch Steps' })).toBeDefined();
  expect(screen.queryByText(/^Waking the server/)).toBeNull();
});

test('the tab is asked for again while the server is not ready', async () => {
  vi.useFakeTimers();
  answers[SHARED] = status(503);
  openLink();

  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByRole('status').textContent).toMatch(/^Waking the server/);

  answers[SHARED] = json(porchShared);
  await act(() => vi.advanceTimersByTimeAsync(RETRY_EVERY_MS));
  expect(screen.getByRole('heading', { name: 'Porch Steps' })).toBeDefined();
  expect(requests()).toEqual([`GET ${SHARED}`, `GET ${SHARED}`]);
});

test('a server that never wakes leaves a Try again key that loads the tab', async () => {
  vi.useFakeTimers();
  answers[SHARED] = status(503);
  openLink();

  await act(() => vi.advanceTimersByTimeAsync(GIVE_UP_AFTER_MS));
  expect(screen.getByRole('alert').textContent).toBe('Riffbook could not load this tab.');
  expect(screen.getByRole('link', { name: 'Sign in' })).toBeDefined();

  answers[SHARED] = json(porchShared);
  fireEvent.click(key('Try again'));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByRole('heading', { name: 'Porch Steps' })).toBeDefined();
});

test('a failed load is not mistaken for a link that no longer works', async () => {
  answers[SHARED] = status(500);
  openLink();

  expect((await screen.findByRole('alert')).textContent).toBe('Riffbook could not load this tab.');
  expect(screen.queryByText('This link no longer works.')).toBeNull();
});

test.each([
  ['another shape', { title: 'Porch Steps', format: 'alphatex' }],
  ['content that is not base64', { title: 'Porch Steps', format: 'alphatex', content: 'not base64 !' }],
])('an answer with %s counts as a failed load', async (_, body) => {
  answers[SHARED] = json(body);
  openLink();

  expect((await screen.findByRole('alert')).textContent).toBe('Riffbook could not load this tab.');
  expect(createSheet).not.toHaveBeenCalled();
});

test('a file that cannot be read says so under the tab’s name', async () => {
  answers[SHARED] = json({ title: 'Porch Steps', format: 'gp', content: base64(text('not a tab file')) });
  openLink();

  expect(await screen.findByRole('heading', { name: 'Porch Steps' })).toBeDefined();
  expect(screen.getByRole('alert').textContent).toBe('This file could not be read. It may be damaged, or not a tab file.');
  expect(screen.getByRole('link', { name: 'Sign in' })).toBeDefined();
});

test('when the files of the playing screen cannot be fetched, Try again reloads the page', async () => {
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  vi.doMock('../player/TabView.tsx', () => {
    throw new TypeError('Failed to fetch dynamically imported module');
  });
  onTestFinished(() => {
    vi.doUnmock('../player/TabView.tsx');
  });
  answers[SHARED] = json(porchShared);
  openLink();

  expect((await screen.findByRole('alert')).textContent).toBe('Riffbook could not load this tab.');
  expect(reload).not.toHaveBeenCalled();
  fireEvent.click(key('Try again'));
  expect(reload).toHaveBeenCalledTimes(1);
  expect(requests()).toEqual([`GET ${SHARED}`]);
});

test('the token never reaches the console, whether the link works or not', async () => {
  await openPorchSteps();
  cleanup();
  answers[SHARED] = status(500);
  openLink();
  await screen.findByText('Riffbook could not load this tab.');

  expect(consoleText()).not.toContain(TOKEN);
});

test('the page tells no other site where its visitor came from', () => {
  const head = new DOMParser().parseFromString(page, 'text/html').head;

  expect(head.querySelector('meta[name="referrer"]')?.getAttribute('content')).toBe('no-referrer');
});
