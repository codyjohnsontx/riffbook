// The Share link key where a person meets it: in the header of the open tab,
// with the playing screen behind its dialog. ShareLink.test.tsx covers the
// dialog itself.
import * as alphaTab from '@coderline/alphatab';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { App } from '../app/App.tsx';
import type { Sheet, SheetEvents } from '../player/engine.ts';
import porchSteps from '../player/fixtures/porch-steps.alphatex?raw';
import { standInForDialogs } from './dialog-stand-in.ts';

alphaTab.Logger.logLevel = alphaTab.LogLevel.None;

// alphaTab cannot draw in the test environment, so the sheet is a stand-in.
const sheet = {
  showTrack: vi.fn<Sheet['showTrack']>(),
  barRect: vi.fn<Sheet['barRect']>(() => ({ x: 0, y: 0, width: 100, height: 80 })),
  barAt: vi.fn<Sheet['barAt']>(() => 0),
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

const TAB_ID = '0198c1f2-7a10-7c3e-9d55-2f6f8f1f2a01';
const TAB = `/api/tabs/${TAB_ID}`;
const TOKEN = 'q3Vx_0aZb-7Jm2LkT9sRwA';

type Answer = () => Response | Promise<Response>;
let answers: Record<string, Answer>;
const fetchMock = vi.fn<typeof fetch>(async (input, init) => answers[`${init?.method ?? 'GET'} ${String(input)}`]());

const json = (body: unknown): Answer => () =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const file = (alphaTex: string): Answer => () =>
  new Response(new TextEncoder().encode(alphaTex), {
    status: 200,
    headers: { 'Content-Type': 'application/octet-stream', 'X-Tab-Format': 'alphatex' },
  });

const key = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const player = () => createSheet.mock.calls.at(-1)![4] as SheetEvents;

function openTab() {
  render(
    <MemoryRouter initialEntries={[`/tabs/${TAB_ID}`]}>
      <App />
    </MemoryRouter>,
  );
  return screen.findByRole('heading', { name: 'Porch Steps' });
}

beforeAll(async () => {
  await import('../player/TabView.tsx');
}, 60_000);

beforeEach(() => {
  answers = {
    'GET /api/me': json({ email: 'player@example.com' }),
    'GET /api/tabs': json([]),
    [`GET ${TAB}`]: json({ title: 'Porch Steps', artist: null, instruments: 'Guitar', tunings: 'Standard' }),
    [`GET ${TAB}/content`]: file(porchSteps),
    [`POST ${TAB}/share`]: json({ token: TOKEN }),
  };
  vi.stubGlobal('fetch', fetchMock);
  standInForDialogs();
  createSheet.mockImplementation((...args: unknown[]) => {
    queueMicrotask((args[4] as SheetEvents).onDrawn);
    return sheet;
  });
  Element.prototype.scrollTo = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test('the open tab has a Share link key beside its name, which shares that tab', async () => {
  await openTab();
  const shareKey = key('Share link');
  expect(screen.getByRole('heading', { name: 'Porch Steps' }).closest('.tab-top')!.contains(shareKey)).toBe(true);
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);

  fireEvent.click(shareKey);

  const dialog = await screen.findByRole('dialog');
  expect(await within(dialog).findByText(`${location.origin}/s/${TOKEN}`)).toBeDefined();
  const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST').map(([input]) => String(input));
  expect(posts).toEqual([`${TAB}/share`]);
});

test('while the dialog is open Space does not start the tab behind it', async () => {
  await openTab();
  // The sheet is asked for a moment after the tab's name shows.
  await waitFor(() => expect(createSheet).toHaveBeenCalledTimes(1));
  act(() => player().onSound({ status: 'ready' }));
  fireEvent.click(key('Share link'));
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByText(`${location.origin}/s/${TOKEN}`);

  // With the focus on nothing, on the dialog's words, and on one of its keys.
  fireEvent.keyDown(document.body, { key: ' ' });
  fireEvent.keyDown(within(dialog).getByText('Link'), { key: ' ' });
  const onKey = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
  key('Copy link').dispatchEvent(onKey);
  expect(sheet.play).not.toHaveBeenCalled();
  // On a key, Space is left to press that key.
  expect(onKey.defaultPrevented).toBe(false);

  fireEvent.click(key('Close'));
  fireEvent.keyDown(document.body, { key: ' ' });
  expect(sheet.play).toHaveBeenCalledTimes(1);
});

test('a file that cannot be read has no Share link key', async () => {
  answers[`GET ${TAB}/content`] = () =>
    new Response(new TextEncoder().encode('not a tab file'), {
      status: 200,
      headers: { 'Content-Type': 'application/octet-stream', 'X-Tab-Format': 'gp' },
    });
  await openTab();

  expect(screen.getByRole('alert').textContent).toBe('This file could not be read. It may be damaged, or not a tab file.');
  expect(screen.queryByRole('button', { name: 'Share link' })).toBeNull();
});
