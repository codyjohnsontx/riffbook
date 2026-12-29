import * as alphaTab from '@coderline/alphatab';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { RETRY_EVERY_MS } from '../app/api.ts';
import appStyles from '../app/App.css?raw';
import { App } from '../app/App.tsx';
import libraryStyles from '../library/library.css?raw';
import tokens from '../look/tokens.css?raw';
import { applyLayout } from '../test-layout.ts';
import type { Sheet, SheetEvents } from './engine.ts';
import { longStudy } from './fixtures/long-study.ts';
import porchSteps from './fixtures/porch-steps.alphatex?raw';
import playerStyles from './player.css?raw';

alphaTab.Logger.logLevel = alphaTab.LogLevel.None;

// alphaTab cannot draw in the test environment, so the sheet is a stand-in
// that records what it was asked for. Reading the file is alphaTab's own.
const sheet = {
  showTrack: vi.fn<Sheet['showTrack']>(),
  // Every bar is 100 wide and 80 high, four to a line.
  barRect: vi.fn<Sheet['barRect']>((bar) => ({
    x: (bar % 4) * 100,
    y: Math.floor(bar / 4) * 80,
    width: 100,
    height: 80,
  })),
  barAt: vi.fn<Sheet['barAt']>((x, y) => Math.floor(y / 80) * 4 + Math.floor(x / 100)),
  play: vi.fn<Sheet['play']>(),
  pause: vi.fn<Sheet['pause']>(),
  seekBar: vi.fn<Sheet['seekBar']>(),
  restart: vi.fn<Sheet['restart']>(),
  setPractice: vi.fn<Sheet['setPractice']>(),
  loadSound: vi.fn<Sheet['loadSound']>(),
  destroy: vi.fn<Sheet['destroy']>(),
};
const createSheet = vi.hoisted(() => vi.fn());
vi.mock('./engine.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./engine.ts')>()),
  createSheet,
}));

const TAB = '/api/tabs/0198c1f2-7a10-7c3e-9d55-2f6f8f1f2a01';
const CONTENT = `${TAB}/content`;

type Answer = () => Response | Promise<Response>;
let answers: Record<string, Answer>;
const fetchMock = vi.fn<typeof fetch>(async (input) => answers[String(input)]());

const json = (body: unknown): Answer => () =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const status = (code: number): Answer => () => new Response(null, { status: code });
const file = (bytes: Uint8Array<ArrayBuffer>, format: string): Answer => () =>
  new Response(bytes, { status: 200, headers: { 'Content-Type': 'application/octet-stream', 'X-Tab-Format': format } });
const text = (alphaTex: string) => new TextEncoder().encode(alphaTex);

// A tab with every field of the API's reply, as both the library list and GET /api/tabs/{id} send it.
const porchTab = {
  id: '0198c1f2-7a10-7c3e-9d55-2f6f8f1f2a01',
  title: 'Porch Steps',
  artist: 'Riffbook fixtures',
  instruments: 'Guitar, Bass, Piano',
  tunings: 'Standard',
  sourceFormat: 'alphatex',
  isDraft: false,
  derivedFromTabId: null,
  createdAtUtc: '2026-12-01T10:00:00.123456Z',
  updatedAtUtc: '2026-12-01T10:00:00.123456Z',
  lastPlayedAtUtc: null,
};

function openTab() {
  render(
    <MemoryRouter initialEntries={[TAB.replace('/api', '')]}>
      <App />
    </MemoryRouter>,
  );
}

async function openPorchSteps() {
  answers[TAB] = json(porchTab);
  answers[CONTENT] = file(text(porchSteps), 'alphatex');
  openTab();
  await screen.findByRole('heading', { name: 'Porch Steps' });
  // The sheet is started a moment after the screen is shown.
  await waitFor(() => expect(createSheet).toHaveBeenCalled());
}

/** What a screen reader is given for the chosen bar. */
function notesRead() {
  return within(screen.getByRole('region', { name: 'Notes' }))
    .queryAllByRole('listitem')
    .map((item) => item.textContent);
}

const key = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

/** What the screen gave the sheet to report to: the player's side of alphaTab's events. */
const player = () => createSheet.mock.calls.at(-1)![4] as SheetEvents;

/** The sounds arrive, as they do a moment after a tab opens. */
function soundsReady() {
  act(() => player().onSound({ status: 'ready' }));
}

/** The player reports that it started, or where it has got to. */
function playerPlays(bar = 0, tick = 0) {
  act(() => {
    player().onPlaying(true);
    player().onPosition(bar, tick, false);
  });
}

const LAST_PLAYED = `${TAB}/last-played`;
const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST').map(([input]) => String(input));

// The app fetches the playing screen, and alphaTab with it, when a tab opens.
// Fetching it once up front keeps that slow first load out of the timed waits.
beforeAll(async () => {
  await import('./TabView.tsx');
}, 60_000);

beforeEach(() => {
  // The frame also loads the library, which is empty unless a test fills it.
  answers = { '/api/me': json({ email: 'player@example.com' }), '/api/tabs': json([]) };
  vi.stubGlobal('fetch', fetchMock);
  // The stand-in reports its first drawing a moment after it is made, as alphaTab does.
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

test('opening a tab loads it from the API and shows its name, its first bar and both displays', async () => {
  await openPorchSteps();

  expect(fetchMock.mock.calls.map(([input]) => String(input)).filter((path) => path.startsWith(TAB))).toEqual([TAB, CONTENT]);
  expect(screen.getByText('Riffbook fixtures')).toBeDefined();
  expect(screen.getByText('Guitar, Bass, Piano / Standard')).toBeDefined();
  expect(screen.getByText('Bar 1 of 8')).toBeDefined();
  expect(notesRead()).toEqual([
    'string 6 fret 0',
    'string 5 fret 2',
    'string 4 fret 2',
    'string 5 fret 2',
    'string 6 fret 0',
    'string 5 fret 2',
    'string 4 fret 4',
    'string 5 fret 2',
  ]);
  expect(key('Notes').getAttribute('aria-pressed')).toBe('true');
  expect(key('Sheet').getAttribute('aria-pressed')).toBe('true');

  // The sheet is asked to draw the first track of the file that was read.
  expect(createSheet).toHaveBeenCalledTimes(1);
  const [host, score, trackIndex] = createSheet.mock.calls[0];
  expect(screen.getByRole('region', { name: 'Sheet' }).contains(host)).toBe(true);
  expect(score.title).toBe('Porch Steps');
  expect(trackIndex).toBe(0);
});

test('the keys under the window are the transport and the two displays, then the practice tools', async () => {
  await openPorchSteps();

  const tabScreen = within(screen.getByRole('main'));
  const names = (keys: HTMLElement[]) => keys.map((button) => button.getAttribute('aria-label') ?? button.textContent);
  // The practice tools are a group of their own, tested in PracticeTools.test.tsx.
  const tools = tabScreen.getByRole('group', { name: 'Practice tools' });
  expect(names(tabScreen.getAllByRole('button').filter((button) => !tools.contains(button)))).toEqual([
    'Play',
    'Restart',
    'Prev bar',
    'Next bar',
    'Notes',
    'Sheet',
  ]);
  expect(names(within(tabScreen.getByRole('group', { name: 'Transport' })).getAllByRole('button'))).toEqual([
    'Play',
    'Restart',
    'Prev bar',
    'Next bar',
  ]);
});

test('a row of the library opens its tab, and the Library key closes it again', async () => {
  answers['/api/tabs'] = json([porchTab]);
  answers[TAB] = json(porchTab);
  answers[CONTENT] = file(text(porchSteps), 'alphatex');
  render(
    <MemoryRouter initialEntries={['/']}>
      <App />
    </MemoryRouter>,
  );

  const row = await screen.findByRole('link', { name: 'Porch Steps' });
  expect(screen.getByRole('main').textContent).toBe('No tab open.');
  expect(createSheet).not.toHaveBeenCalled();

  fireEvent.click(row);
  expect(await screen.findByRole('heading', { name: 'Porch Steps' })).toBeDefined();
  expect(screen.getByText('Bar 1 of 8')).toBeDefined();
  expect(row.getAttribute('aria-current')).toBe('page');

  // On a phone this key is the way back from the tab to the library.
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Back' })).getByRole('link', { name: 'Library' }));
  expect(screen.getByRole('main').textContent).toBe('No tab open.');
  expect(screen.getByRole('link', { name: 'Porch Steps' }).getAttribute('aria-current')).toBeNull();
});

test('renaming tabs in the library changes the heading of the open one, without loading it again', async () => {
  const other = { ...porchTab, id: '0198c1f2-7a10-7c3e-9d55-2f6f8f1f2a02', title: 'Island Strum' };
  answers['/api/tabs'] = json([porchTab, other]);
  await openPorchSteps();
  fireEvent.click(key('Next bar'));
  const loads = () => fetchMock.mock.calls.filter(([input, init]) => String(input).startsWith(TAB) && init?.method !== 'PATCH');
  expect(loads()).toHaveLength(2);

  async function rename(from: string, to: string) {
    fireEvent.click(await screen.findByRole('button', { name: `Rename or delete ${from}` }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: to } });
    fireEvent.click(key('Save'));
    await screen.findByRole('link', { name: to });
  }

  answers[TAB] = json({ ...porchTab, title: 'Back Porch', artist: 'The Steps' });
  await rename('Porch Steps', 'Back Porch');
  const openTabScreen = within(screen.getByRole('main'));
  expect(openTabScreen.getByRole('heading').textContent).toBe('Back Porch');
  expect(openTabScreen.getByText('The Steps')).toBeDefined();

  answers[`/api/tabs/${other.id}`] = json({ ...other, title: 'Harbour Strum' });
  await rename('Island Strum', 'Harbour Strum');
  expect(openTabScreen.getByRole('heading').textContent).toBe('Back Porch');

  expect(screen.getByText('Bar 2 of 8')).toBeDefined();
  expect(loads()).toHaveLength(2);
  expect(createSheet).toHaveBeenCalledTimes(1);

  // Opened again later, the tab has the title the API gives it then.
  fireEvent.click(screen.getByRole('link', { name: 'Riffbook' }));
  answers[TAB] = json({ ...porchTab, title: 'Renamed Elsewhere' });
  fireEvent.click(screen.getByRole('link', { name: 'Back Porch' }));
  expect(await screen.findByRole('heading', { name: 'Renamed Elsewhere' })).toBeDefined();
});

test('the bar keys step through the bars and stop at both ends', async () => {
  await openPorchSteps();
  expect(key('Prev bar').disabled).toBe(true);

  fireEvent.click(key('Next bar'));
  fireEvent.click(key('Next bar'));
  expect(screen.getByText('Bar 3 of 8')).toBeDefined();
  expect(notesRead()[2]).toBe('string 5 muted');
  expect(key('Prev bar').disabled).toBe(false);

  fireEvent.click(key('Prev bar'));
  expect(screen.getByText('Bar 2 of 8')).toBeDefined();

  for (let i = 0; i < 10; i++) {
    fireEvent.click(key('Next bar'));
  }
  expect(screen.getByText('Bar 8 of 8')).toBeDefined();
  expect(key('Next bar').disabled).toBe(true);
});

test('another bar or track starts with its first notes in view', async () => {
  await openPorchSteps();
  const grid = () => screen.getByRole('region', { name: 'Notes' }).querySelector('.notes-grid')!;

  grid().scrollLeft = 120;
  expect(grid().scrollLeft).toBe(120);
  fireEvent.click(key('Next bar'));
  expect(grid().scrollLeft).toBe(0);

  grid().scrollLeft = 120;
  fireEvent.change(screen.getByRole('combobox', { name: 'Track' }), { target: { value: '1' } });
  expect(grid().scrollLeft).toBe(0);
});

test('an empty bar says so', async () => {
  await openPorchSteps();

  for (let i = 0; i < 3; i++) {
    fireEvent.click(key('Next bar'));
  }
  expect(screen.getByText('Bar 4 of 8')).toBeDefined();
  expect(notesRead()).toEqual([]);
  expect(screen.getByText('No notes in this bar.')).toBeDefined();
});

test('Notes and Sheet each switch their own display, and the last one lit stays lit', async () => {
  await openPorchSteps();
  const sheetDisplay = screen.getByRole('region', { name: 'Sheet' });

  fireEvent.click(key('Sheet'));
  expect(key('Sheet').getAttribute('aria-pressed')).toBe('false');
  expect(sheetDisplay.hidden).toBe(true);
  expect(screen.getByRole('region', { name: 'Notes' })).toBeDefined();

  // Notes is the only one lit now, so pressing it changes nothing.
  fireEvent.click(key('Notes'));
  expect(key('Notes').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('region', { name: 'Notes' })).toBeDefined();

  fireEvent.click(key('Sheet'));
  fireEvent.click(key('Notes'));
  expect(key('Notes').getAttribute('aria-pressed')).toBe('false');
  expect(screen.queryByRole('region', { name: 'Notes' })).toBeNull();
  expect(sheetDisplay.hidden).toBe(false);

  fireEvent.click(key('Sheet'));
  expect(key('Sheet').getAttribute('aria-pressed')).toBe('true');
  expect(sheetDisplay.hidden).toBe(false);

  // The sheet was drawn once and kept through all of it.
  expect(createSheet).toHaveBeenCalledTimes(1);
  expect(sheet.destroy).not.toHaveBeenCalled();
});

test('the track picker changes both displays to another track', async () => {
  await openPorchSteps();
  const picker = screen.getByRole('combobox', { name: 'Track' });
  expect(within(picker).getAllByRole('option').map((option) => option.textContent)).toEqual(['Guitar', 'Bass', 'Keys']);

  fireEvent.change(picker, { target: { value: '1' } });
  expect(sheet.showTrack).toHaveBeenCalledExactlyOnceWith(1);
  expect(notesRead()).toEqual([
    'string 4 fret 0',
    'string 4 fret 0',
    'string 4 fret 0',
    'string 4 fret 2',
    'string 4 fret 3',
  ]);
  // A bass has four strings, drawn from the highest down.
  const drawn = screen.getByRole('region', { name: 'Notes' }).querySelector('.notes-grid')!;
  expect([...drawn.querySelectorAll('.notes-string')].map((label) => label.textContent)).toEqual([
    '1 G',
    '2 D',
    '3 A',
    '4 E',
  ]);

  fireEvent.change(picker, { target: { value: '2' } });
  expect(sheet.showTrack).toHaveBeenLastCalledWith(2);
  expect(screen.getByText('This track has no tab, so there are no frets to show.')).toBeDefined();
});

test('a file with one track has no track picker', async () => {
  answers[TAB] = json({ title: 'Long Study' });
  answers[CONTENT] = file(text(longStudy(180)), 'alphatex');
  openTab();

  expect(await screen.findByText('Bar 1 of 180')).toBeDefined();
  expect(screen.queryByRole('combobox')).toBeNull();
});

test('clicking a bar in the sheet chooses it, marks it and brings it into view', async () => {
  await openPorchSteps();
  const page = screen.getByRole('region', { name: 'Sheet' }).querySelector('.sheet-page')!;
  const mark = () => page.querySelector<HTMLElement>('.sheet-mark')!;
  // The mark appears once the sheet reports its first drawing.
  await waitFor(() => expect(mark().dataset.bar).toBe('1'));
  expect(screen.queryByText('Drawing the sheet.')).toBeNull();

  // The stand-in sheet has bar 6 at the second place of its second line.
  fireEvent.click(page, { clientX: 150, clientY: 100 });
  expect(sheet.barAt).toHaveBeenLastCalledWith(150, 100);
  expect(screen.getByText('Bar 6 of 8')).toBeDefined();
  expect(notesRead()).toEqual([
    'string 1 fret 0, string 2 fret 1, string 3 fret 2, string 4 fret 2, string 5 fret 0',
    'string 1 fret 0, string 2 fret 1, string 3 fret 0, string 4 fret 2, string 5 fret 3',
  ]);
  expect(mark().dataset.bar).toBe('6');
  expect(mark().style.left).toBe('100px');
  expect(mark().style.top).toBe('80px');
  expect(Element.prototype.scrollTo).toHaveBeenCalled();

  // A click between bars chooses nothing.
  sheet.barAt.mockReturnValueOnce(null);
  fireEvent.click(page, { clientX: 5, clientY: 5 });
  expect(screen.getByText('Bar 6 of 8')).toBeDefined();
});

test('stepping to a bar on the same line brings it back into view after the sheet was scrolled away', async () => {
  await openPorchSteps();
  const view = screen.getByRole('region', { name: 'Sheet' });
  await waitFor(() => expect(view.querySelector('.sheet-mark')).not.toBeNull());
  Object.defineProperty(view, 'clientHeight', { value: 200 });
  const scrollTo = vi.mocked(Element.prototype.scrollTo);

  // Bars 1 to 4 are on the first line, 80 high, so bar 2 is in view already.
  scrollTo.mockClear();
  fireEvent.click(key('Next bar'));
  expect(scrollTo).not.toHaveBeenCalled();

  view.scrollTop = 500;
  fireEvent.click(key('Next bar'));
  expect(scrollTo).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ top: 0 }));
});

test('a Guitar Pro file is read as well as a text one', async () => {
  const score = new alphaTab.importer.AlphaTexImporter();
  score.initFromString(porchSteps, new alphaTab.Settings());
  const guitarPro = new alphaTab.exporter.Gp7Exporter().export(score.readScore(), new alphaTab.Settings());
  answers[TAB] = json({ ...porchTab, sourceFormat: 'gp' });
  answers[CONTENT] = file(new Uint8Array(guitarPro), 'gp');
  openTab();

  expect(await screen.findByText('Bar 1 of 8')).toBeDefined();
  expect(notesRead()[0]).toBe('string 6 fret 0');
});

test('a damaged file shows a message in place of the displays', async () => {
  answers[TAB] = json(porchTab);
  answers[CONTENT] = file(new Uint8Array([80, 75, 3, 4, 0, 1, 2, 3, 4, 5, 6, 7]), 'gp');
  openTab();

  expect((await screen.findByRole('alert')).textContent).toBe(
    'This file could not be read. It may be damaged, or not a tab file.',
  );
  expect(screen.getByRole('heading', { name: 'Porch Steps' })).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Notes' })).toBeNull();
  expect(createSheet).not.toHaveBeenCalled();
});

test('a failure while drawing the sheet is said in the sheet display', async () => {
  createSheet.mockImplementation((...args: unknown[]) => {
    queueMicrotask((args[4] as SheetEvents).onError);
    return sheet;
  });
  await openPorchSteps();

  expect((await screen.findByRole('alert')).textContent).toBe('The sheet could not be drawn.');
  // The notes display does not depend on the drawing.
  expect(notesRead()[0]).toBe('string 6 fret 0');
});

test('the message about a failed drawing goes once a later one succeeds', async () => {
  await openPorchSteps();
  const { onDrawn, onError } = player();

  act(() => onError());
  expect(screen.getByRole('alert').textContent).toBe('The sheet could not be drawn.');
  act(() => onDrawn());
  expect(screen.queryByRole('alert')).toBeNull();
});

test('another track can be drawn after the first drawing failed', async () => {
  createSheet.mockImplementation((...args: unknown[]) => {
    queueMicrotask((args[4] as SheetEvents).onError);
    return sheet;
  });
  await openPorchSteps();
  expect((await screen.findByRole('alert')).textContent).toBe('The sheet could not be drawn.');
  expect(sheet.showTrack).not.toHaveBeenCalled();

  fireEvent.change(screen.getByRole('combobox', { name: 'Track' }), { target: { value: '1' } });
  expect(sheet.showTrack).toHaveBeenCalledExactlyOnceWith(1);

  act(() => player().onDrawn());
  expect(screen.queryByRole('alert')).toBeNull();
});

function applyStyles(css: string) {
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent = css;
  onTestFinished(() => style.remove());
}

test('the styles that come with the playing screen leave the library as it was', async () => {
  answers['/api/tabs'] = json([porchTab]);
  await openPorchSteps();
  applyStyles(appStyles);
  applyStyles(libraryStyles);

  const library = screen.getByRole('complementary', { name: 'Library' });
  const looks = () =>
    [...library.querySelectorAll('*')].map((element) => {
      const style = getComputedStyle(element);
      return Array.from(style, (name) => `${name}: ${style.getPropertyValue(name)}`);
    });

  fireEvent.click(await screen.findByRole('button', { name: 'Rename or delete Porch Steps' }));
  const renaming = looks();
  fireEvent.click(key('Delete'));
  const deleting = looks();

  applyStyles(playerStyles);
  expect(looks()).toEqual(deleting);
  fireEvent.click(key('Keep'));
  fireEvent.click(screen.getByRole('button', { name: 'Rename or delete Porch Steps' }));
  expect(looks()).toEqual(renaming);
});

test('the Try again key is laid out without the styles of the playing screen', async () => {
  answers[TAB] = status(500);
  answers[CONTENT] = status(500);
  applyStyles(appStyles);
  openTab();

  const keys = getComputedStyle((await screen.findByRole('button', { name: 'Try again' })).parentElement!);
  expect(keys.display).toBe('flex');
  expect(keys.getPropertyValue('align-self')).toBe('end');
});

test('a tab that does not exist says so', async () => {
  answers[TAB] = status(404);
  answers[CONTENT] = status(404);
  openTab();

  expect((await screen.findByRole('alert')).textContent).toBe('This tab does not exist. It may have been deleted.');
  expect(createSheet).not.toHaveBeenCalled();
});

test('once a tab is known not to exist, its file is not asked for again', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  answers[TAB] = status(404);
  // The server is still waking for the file, which the app would go on asking for.
  answers[CONTENT] = status(503);
  openTab();
  expect((await screen.findByRole('alert')).textContent).toBe('This tab does not exist. It may have been deleted.');

  const asked = () => fetchMock.mock.calls.filter(([input]) => input === CONTENT).length;
  const before = asked();
  await act(() => vi.advanceTimersByTimeAsync(3 * RETRY_EVERY_MS));
  expect(asked()).toBe(before);
  expect(screen.queryByText('Waking the server', { exact: false })).toBeNull();
});

test.each([
  [390, 844],
  // A phone held sideways: the notes and the sheet do not fit a window as low as the screen.
  [844, 390],
  [932, 430],
])('on a %i by %i screen the window is at least 460 pixels high, and the page scrolls', async (width, height) => {
  await openPorchSteps();
  applyLayout(tokens + appStyles + playerStyles, width, height);

  expect(getComputedStyle(document.querySelector('.player-window')!).flexBasis).toBe('460px');
  expect(getComputedStyle(document.querySelector('.frame')!).height).toBe('auto');
});

test.each([
  [1024, 600],
  [1440, 900],
])('on a %i by %i screen the window has no least height, and the frame fits the screen', async (width, height) => {
  await openPorchSteps();
  applyLayout(tokens + appStyles + playerStyles, width, height);

  const window = getComputedStyle(document.querySelector('.player-window')!);
  expect(window.flexBasis).toBe('0%');
  expect(window.minHeight).toBe('0px');
  expect(getComputedStyle(document.querySelector('.frame')!).height).not.toBe('auto');
});

test('a tab that fails to load can be tried again', async () => {
  answers[TAB] = status(500);
  answers[CONTENT] = status(500);
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  openTab();

  expect((await screen.findByRole('alert')).textContent).toBe('Riffbook could not load this tab.');

  answers[TAB] = json(porchTab);
  answers[CONTENT] = file(text(porchSteps), 'alphatex');
  fireEvent.click(key('Try again'));
  expect(await screen.findByRole('heading', { name: 'Porch Steps' })).toBeDefined();
  expect(reload).not.toHaveBeenCalled();
});

test('when the files of the playing screen cannot be fetched, Try again reloads the page', async () => {
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  vi.doMock('./TabView.tsx', () => {
    throw new TypeError('Failed to fetch dynamically imported module');
  });
  onTestFinished(() => {
    vi.doUnmock('./TabView.tsx');
  });
  answers[TAB] = json(porchTab);
  answers[CONTENT] = file(text(porchSteps), 'alphatex');
  openTab();

  expect((await screen.findByRole('alert')).textContent).toBe('Riffbook could not load this tab.');
  expect(reload).not.toHaveBeenCalled();
  fireEvent.click(key('Try again'));
  expect(reload).toHaveBeenCalledTimes(1);
});

test('an answer that is not a tab counts as a failed load', async () => {
  answers[TAB] = json({ detail: 'unexpected' });
  answers[CONTENT] = file(text(porchSteps), 'alphatex');
  openTab();

  expect((await screen.findByRole('alert')).textContent).toBe('Riffbook could not load this tab.');
});

test('leaving the tab stops alphaTab', async () => {
  await openPorchSteps();

  fireEvent.click(screen.getByRole('link', { name: 'Riffbook' }));
  expect(screen.getByRole('main').textContent).toBe('No tab open.');
  expect(sheet.destroy).toHaveBeenCalledTimes(1);
});

test('Play waits for the sounds, and the window says how far they have come', async () => {
  await openPorchSteps();

  const tabScreen = within(screen.getByRole('main'));
  expect(key('Play').disabled).toBe(true);
  expect(tabScreen.getByRole('status').textContent).toBe('Loading sounds');
  act(() => player().onSound({ status: 'loading', percent: 40 }));
  expect(tabScreen.getByRole('status').textContent).toBe('Loading sounds 40%');

  soundsReady();
  expect(tabScreen.queryByRole('status')).toBeNull();
  expect(key('Play').disabled).toBe(false);
  // The bars can be looked through without the sounds.
  expect(key('Next bar').disabled).toBe(false);
});

test('sounds that do not load are said, and can be loaded again', async () => {
  await openPorchSteps();
  act(() => player().onSound({ status: 'failed' }));

  expect(screen.getByRole('alert').textContent).toBe('The sounds did not load.');
  expect(key('Play').disabled).toBe(true);

  fireEvent.click(key('Load the sounds again'));
  expect(sheet.loadSound).toHaveBeenCalledTimes(1);
  act(() => player().onSound({ status: 'loading', percent: null }));
  expect(screen.queryByRole('alert')).toBeNull();
  soundsReady();
  expect(key('Play').disabled).toBe(false);
});

test('the play key starts the player, and becomes Pause once the player says it is playing', async () => {
  await openPorchSteps();
  soundsReady();

  fireEvent.click(key('Play'));
  expect(sheet.play).toHaveBeenCalledTimes(1);
  // The key follows the player, not the press.
  expect(key('Play')).toBeDefined();

  playerPlays();
  fireEvent.click(key('Pause'));
  expect(sheet.pause).toHaveBeenCalledTimes(1);
  act(() => player().onPlaying(false));
  expect(key('Play')).toBeDefined();
});

test('while playing, the bar counter, the notes and the mark on the sheet follow the player', async () => {
  await openPorchSteps();
  soundsReady();
  const mark = () => screen.getByRole('region', { name: 'Sheet' }).querySelector<HTMLElement>('.sheet-mark')!;
  await waitFor(() => expect(mark().dataset.bar).toBe('1'));

  playerPlays(0, 0);
  act(() => player().onPosition(2, 0, false));
  expect(screen.getByText('Bar 3 of 8')).toBeDefined();
  expect(notesRead()[2]).toBe('string 5 muted');
  expect(mark().dataset.bar).toBe('3');

  // When the tune ends alphaTab stops and goes back to the start.
  act(() => {
    player().onPlaying(false);
    player().onPosition(0, 0, false);
  });
  expect(screen.getByText('Bar 1 of 8')).toBeDefined();
  expect(key('Play')).toBeDefined();
});

test('a line in the notes display marks the moment being played', async () => {
  await openPorchSteps();
  soundsReady();
  const column = () => screen.getByRole('region', { name: 'Notes' }).querySelector<HTMLElement>('.notes-now')!.style.gridColumnStart;
  // The first column holds the names of the strings.
  expect(column()).toBe('2');

  // Bar 1 of the guitar is eight eighth notes, 480 ticks each.
  playerPlays(0, 100);
  expect(column()).toBe('2');
  act(() => player().onPosition(0, 480, false));
  expect(column()).toBe('3');
  act(() => player().onPosition(0, 3700, false));
  expect(column()).toBe('9');

  act(() => player().onPosition(1, 0, false));
  expect(column()).toBe('2');
});

test('in a tune with swing the line waits for the note to be played, not for where it is written', async () => {
  // Eighth notes with a triplet feel: the second of each pair is played at tick 640, not at 480 where it is written.
  const swing = '\\tf triplet-8th 3.3.8 5.3 7.3 8.3 3.3 5.3 7.3 8.3 |';
  answers[TAB] = json({ ...porchTab, title: 'Swing Study' });
  answers[CONTENT] = file(text(swing), 'alphatex');
  openTab();
  await screen.findByRole('heading', { name: 'Swing Study' });
  soundsReady();
  const column = () => screen.getByRole('region', { name: 'Notes' }).querySelector<HTMLElement>('.notes-now')!.style.gridColumnStart;

  // The player works out when each beat is played, and gives that to the screen once it is ready.
  const played = [0, 640, 960, 1600, 1920, 2560, 2880, 3520];
  act(() =>
    player().onTimes({
      getRelativeBeatPlaybackRange: (beat) => ({ startTick: played[beat.index], endTick: played[beat.index] + 320 }),
    }),
  );

  playerPlays(0, 500);
  expect(column()).toBe('2');
  act(() => player().onPosition(0, 640, false));
  expect(column()).toBe('3');
});

test('after a pause on a track with no tab, the line is at the note the player stopped on when a track with tab is chosen', async () => {
  await openPorchSteps();
  soundsReady();
  const picker = screen.getByRole('combobox', { name: 'Track' });
  const column = () => screen.getByRole('region', { name: 'Notes' }).querySelector<HTMLElement>('.notes-now')!.style.gridColumnStart;

  // The keys have no tab, so there is no line to move while they are shown.
  fireEvent.change(picker, { target: { value: '2' } });
  playerPlays(0, 0);
  act(() => player().onPosition(0, 1500, false));
  act(() => player().onPlaying(false));

  // Bar 1 of the guitar is eight eighth notes, 480 ticks each: tick 1500 is in the fourth.
  fireEvent.change(picker, { target: { value: '0' } });
  expect(column()).toBe('5');

  // A bar chosen by hand starts at its first note on any track.
  fireEvent.change(picker, { target: { value: '2' } });
  fireEvent.click(key('Next bar'));
  fireEvent.change(picker, { target: { value: '0' } });
  expect(column()).toBe('2');
});

test('the bar counter is read out when a bar is chosen by hand, not on every bar while playing', async () => {
  await openPorchSteps();
  soundsReady();
  const counter = screen.getByText('Bar 1 of 8');

  expect(counter.getAttribute('aria-live')).toBe('polite');
  playerPlays();
  expect(counter.getAttribute('aria-live')).toBe('off');
  act(() => player().onPlaying(false));
  expect(counter.getAttribute('aria-live')).toBe('polite');
});

test('the bar keys, Restart and a click on the sheet move the player as well as the displays', async () => {
  await openPorchSteps();
  soundsReady();
  const page = screen.getByRole('region', { name: 'Sheet' }).querySelector('.sheet-page')!;
  await waitFor(() => expect(page.querySelector('.sheet-mark')).not.toBeNull());

  fireEvent.click(key('Next bar'));
  fireEvent.click(key('Next bar'));
  expect(sheet.seekBar).toHaveBeenLastCalledWith(2);
  fireEvent.click(key('Prev bar'));
  expect(sheet.seekBar).toHaveBeenLastCalledWith(1);

  fireEvent.click(page, { clientX: 150, clientY: 100 });
  expect(sheet.seekBar).toHaveBeenLastCalledWith(5);
  expect(screen.getByText('Bar 6 of 8')).toBeDefined();

  fireEvent.click(key('Restart'));
  expect(sheet.restart).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Bar 1 of 8')).toBeDefined();
  expect(sheet.seekBar).toHaveBeenCalledTimes(4);
});

test('a bar chosen while playing starts at its first notes, and the player plays on from there', async () => {
  await openPorchSteps();
  soundsReady();
  playerPlays(0, 1500);

  fireEvent.click(key('Next bar'));
  expect(sheet.seekBar).toHaveBeenLastCalledWith(1);
  expect(sheet.pause).not.toHaveBeenCalled();
  expect(key('Pause')).toBeDefined();
  expect(screen.getByRole('region', { name: 'Notes' }).querySelector<HTMLElement>('.notes-now')!.style.gridColumnStart).toBe('2');
});

test('with auto-scroll off the sheet moves only for a bar chosen by hand', async () => {
  await openPorchSteps();
  soundsReady();
  const view = screen.getByRole('region', { name: 'Sheet' });
  await waitFor(() => expect(view.querySelector('.sheet-mark')).not.toBeNull());
  Object.defineProperty(view, 'clientHeight', { value: 100 });
  const scrollTo = vi.mocked(Element.prototype.scrollTo);
  expect(key('Auto-scroll').getAttribute('aria-pressed')).toBe('true');

  // The stand-in sheet has four bars to a line, so bar 5 is on the second line, out of view.
  playerPlays(0, 0);
  scrollTo.mockClear();
  act(() => player().onPosition(4, 0, false));
  expect(scrollTo).toHaveBeenCalledTimes(1);

  fireEvent.click(key('Auto-scroll'));
  expect(key('Auto-scroll').getAttribute('aria-pressed')).toBe('false');
  scrollTo.mockClear();
  act(() => player().onPosition(0, 0, false));
  act(() => player().onPosition(4, 0, false));
  expect(scrollTo).not.toHaveBeenCalled();

  // Stopping is not choosing a bar, and neither is going back to the start when the tune ends.
  act(() => player().onPlaying(false));
  expect(scrollTo).not.toHaveBeenCalled();
  act(() => player().onPosition(0, 0, false));
  expect(scrollTo).not.toHaveBeenCalled();

  fireEvent.click(view.querySelector('.sheet-page')!, { clientX: 50, clientY: 100 });
  expect(screen.getByText('Bar 5 of 8')).toBeDefined();
  expect(scrollTo).toHaveBeenCalledTimes(1);

  // Chosen while playing, a bar is brought into view too.
  playerPlays(0, 0);
  expect(scrollTo).toHaveBeenCalledTimes(1);
  view.scrollTop = 200;
  fireEvent.click(key('Restart'));
  expect(scrollTo).toHaveBeenCalledTimes(2);

  // Switched on again, the sheet goes to the bar the player is at.
  fireEvent.click(key('Auto-scroll'));
  expect(scrollTo).toHaveBeenCalledTimes(3);
  fireEvent.click(key('Auto-scroll'));
  expect(scrollTo).toHaveBeenCalledTimes(3);
});

test('Space plays and pauses', async () => {
  await openPorchSteps();
  soundsReady();

  const press = fireEvent.keyDown(document.body, { key: ' ' });
  expect(sheet.play).toHaveBeenCalledTimes(1);
  // Not left to the browser, which would scroll the page.
  expect(press).toBe(false);

  playerPlays();
  fireEvent.keyDown(screen.getByRole('region', { name: 'Sheet' }), { key: ' ' });
  expect(sheet.pause).toHaveBeenCalledTimes(1);
});

test('Space held down plays or pauses once and does not scroll', async () => {
  await openPorchSteps();
  soundsReady();
  const view = screen.getByRole('region', { name: 'Sheet' });

  fireEvent.keyDown(view, { key: ' ' });
  playerPlays();
  expect(fireEvent.keyDown(view, { key: ' ', repeat: true })).toBe(false);
  expect(fireEvent.keyDown(document.body, { key: ' ', repeat: true })).toBe(false);
  expect(sheet.play).toHaveBeenCalledTimes(1);
  expect(sheet.pause).not.toHaveBeenCalled();
});

test('Space on a key that has the focus plays or pauses once and does not press the key', async () => {
  await openPorchSteps();
  soundsReady();
  const nextBar = key('Next bar');
  nextBar.focus();

  // Key down, held, and let go: a browser presses a key with Space unless each of these is taken from it.
  expect(fireEvent.keyDown(nextBar, { key: ' ' })).toBe(false);
  expect(sheet.play).toHaveBeenCalledTimes(1);
  playerPlays();
  expect(fireEvent.keyDown(nextBar, { key: ' ', repeat: true })).toBe(false);
  expect(fireEvent.keyUp(nextBar, { key: ' ' })).toBe(false);
  expect(sheet.play).toHaveBeenCalledTimes(1);
  expect(sheet.pause).not.toHaveBeenCalled();
  expect(sheet.seekBar).not.toHaveBeenCalled();

  // The next press pauses, on the play key as on any other.
  expect(fireEvent.keyDown(key('Pause'), { key: ' ' })).toBe(false);
  expect(fireEvent.keyUp(key('Pause'), { key: ' ' })).toBe(false);
  expect(sheet.pause).toHaveBeenCalledTimes(1);
  expect(sheet.play).toHaveBeenCalledTimes(1);

  // Once Space is let go, a key up is the browser's again.
  expect(fireEvent.keyUp(nextBar, { key: ' ' })).toBe(true);
  // Enter is never taken: it presses the key.
  expect(fireEvent.keyDown(nextBar, { key: 'Enter' })).toBe(true);
  expect(fireEvent.keyUp(nextBar, { key: 'Enter' })).toBe(true);
  expect(sheet.pause).toHaveBeenCalledTimes(1);
});

test('Space is left alone while typing, on a slider or a selector, and with a modifier', async () => {
  answers['/api/tabs'] = json([porchTab]);
  await openPorchSteps();
  soundsReady();
  await screen.findByRole('link', { name: 'Porch Steps' });

  for (const field of [
    screen.getByRole('searchbox'),
    screen.getByRole('combobox', { name: 'Track' }),
    screen.getByRole('slider', { name: 'Speed %' }),
  ]) {
    expect(fireEvent.keyDown(field, { key: ' ' })).toBe(true);
    expect(fireEvent.keyUp(field, { key: ' ' })).toBe(true);
  }
  expect(fireEvent.keyDown(key('Next bar'), { key: ' ', shiftKey: true })).toBe(true);
  fireEvent.keyDown(document.body, { key: ' ', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'Enter' });
  expect(sheet.play).not.toHaveBeenCalled();

  // A row of the library is a link, which Space does not press.
  fireEvent.keyDown(screen.getByRole('link', { name: 'Porch Steps' }), { key: ' ' });
  expect(sheet.play).toHaveBeenCalledTimes(1);
});

test('Space presses the key that has the focus in a form and in a dialog', async () => {
  answers['/api/tabs'] = json([porchTab]);
  await openPorchSteps();
  soundsReady();

  // The form that renames a tab, and the question it asks before a tab is deleted.
  fireEvent.click(await screen.findByRole('button', { name: 'Rename or delete Porch Steps' }));
  expect(fireEvent.keyDown(key('Save'), { key: ' ' })).toBe(true);
  expect(fireEvent.keyUp(key('Save'), { key: ' ' })).toBe(true);
  fireEvent.click(key('Delete'));
  const question = screen.getByRole('alertdialog');
  expect(fireEvent.keyDown(within(question).getByRole('button', { name: 'Keep' }), { key: ' ' })).toBe(true);
  expect(fireEvent.keyDown(within(question).getByText('This cannot be undone.'), { key: ' ' })).toBe(true);
  expect(sheet.play).not.toHaveBeenCalled();
});

test('Space presses the key that has the focus in a menu and in a list that a key has opened', async () => {
  await openPorchSteps();
  soundsReady();
  const made = document.createElement('div');
  made.innerHTML = `
    <div role="menu"><button role="menuitem">In a menu</button></div>
    <button aria-expanded="false" aria-controls="formats">Opener</button>
    <div id="formats"><button>In the list</button></div>`;
  document.body.append(made);
  onTestFinished(() => made.remove());

  expect(fireEvent.keyDown(screen.getByRole('menuitem', { name: 'In a menu' }), { key: ' ' })).toBe(true);
  expect(sheet.play).not.toHaveBeenCalled();

  // While the list is closed its keys are like any other, and so is the key that opens it.
  expect(fireEvent.keyDown(key('In the list'), { key: ' ' })).toBe(false);
  expect(sheet.play).toHaveBeenCalledTimes(1);
  fireEvent.keyUp(key('In the list'), { key: ' ' });
  expect(fireEvent.keyDown(key('Opener'), { key: ' ' })).toBe(false);
  expect(sheet.play).toHaveBeenCalledTimes(2);
  fireEvent.keyUp(key('Opener'), { key: ' ' });

  // While it is open, Space presses its keys, and on the key that opened it Space closes it.
  key('Opener').setAttribute('aria-expanded', 'true');
  expect(fireEvent.keyDown(key('In the list'), { key: ' ' })).toBe(true);
  expect(fireEvent.keyUp(key('In the list'), { key: ' ' })).toBe(true);
  expect(fireEvent.keyDown(key('Opener'), { key: ' ' })).toBe(true);
  expect(fireEvent.keyUp(key('Opener'), { key: ' ' })).toBe(true);
  expect(sheet.play).toHaveBeenCalledTimes(2);
});

test('Space does nothing until the sounds are ready, and nothing once the tab is closed', async () => {
  await openPorchSteps();

  expect(fireEvent.keyDown(document.body, { key: ' ' })).toBe(true);
  // A key that has the focus is pressed by Space as usual, so no key goes dead while the sounds load.
  expect(fireEvent.keyDown(key('Next bar'), { key: ' ' })).toBe(true);
  expect(fireEvent.keyUp(key('Next bar'), { key: ' ' })).toBe(true);
  expect(sheet.play).not.toHaveBeenCalled();

  // Sounds that arrive while Space is held on a key do not take that press from the key.
  fireEvent.keyDown(key('Next bar'), { key: ' ' });
  soundsReady();
  expect(fireEvent.keyDown(key('Next bar'), { key: ' ', repeat: true })).toBe(true);
  expect(fireEvent.keyUp(key('Next bar'), { key: ' ' })).toBe(true);
  expect(sheet.play).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('link', { name: 'Riffbook' }));
  expect(screen.getByRole('main').textContent).toBe('No tab open.');
  expect(fireEvent.keyDown(document.body, { key: ' ' })).toBe(true);
  expect(fireEvent.keyDown(screen.getByRole('button', { name: 'Sign out' }), { key: ' ' })).toBe(true);
  expect(sheet.play).not.toHaveBeenCalled();
});

test('a browser that holds the sound back is said, until Play is pressed again', async () => {
  await openPorchSteps();
  soundsReady();

  fireEvent.click(key('Play'));
  act(() => {
    player().onPlaying(true);
    player().onHeld();
    player().onPlaying(false);
  });
  expect(screen.getByRole('alert').textContent).toBe('The browser is holding the sound back. Press Play again.');
  // Nothing was heard, so nothing is saved as played.
  expect(posts()).toEqual([]);

  fireEvent.click(key('Play'));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(sheet.play).toHaveBeenCalledTimes(2);
});

test('a bar chosen while the browser holds the sound back does not count as heard', async () => {
  answers[LAST_PLAYED] = status(204);
  await openPorchSteps();
  soundsReady();

  // The player counts itself as playing for a moment before it finds that no sound comes out.
  fireEvent.click(key('Play'));
  act(() => player().onPlaying(true));
  fireEvent.click(key('Next bar'));
  act(() => player().onPosition(1, 0, true));
  act(() => {
    player().onHeld();
    player().onPlaying(false);
  });
  expect(screen.getByRole('alert').textContent).toBe('The browser is holding the sound back. Press Play again.');
  expect(posts()).toEqual([]);

  // Pressed again, it plays on from that bar, and that is heard.
  fireEvent.click(key('Play'));
  act(() => player().onPlaying(true));
  act(() => player().onPosition(1, 30, false));
  expect(posts()).toEqual([LAST_PLAYED]);
});

test('last played is saved once for each time the tab is opened, when it is first heard', async () => {
  answers['/api/tabs'] = json([porchTab]);
  answers[LAST_PLAYED] = status(204);
  await openPorchSteps();
  soundsReady();
  const row = () => screen.getByRole('link', { name: 'Porch Steps' }).closest('li')!;
  await waitFor(() => expect(row().textContent).toContain('Not played yet'));

  // Looking through the bars is not playing.
  fireEvent.click(key('Next bar'));
  act(() => player().onPosition(1, 0, false));
  fireEvent.click(key('Play'));
  act(() => player().onPlaying(true));
  expect(posts()).toEqual([]);

  act(() => player().onPosition(1, 30, false));
  expect(posts()).toEqual([LAST_PLAYED]);
  const [, sent] = fetchMock.mock.calls.find(([input]) => String(input) === LAST_PLAYED)!;
  expect(new Headers(sent!.headers).get('X-Riffbook')).toBe('1');
  // The row says so without the library being loaded again.
  await waitFor(() => expect(row().textContent).toContain('Played today'));
  expect(fetchMock.mock.calls.filter(([input]) => String(input) === '/api/tabs')).toHaveLength(1);

  act(() => player().onPlaying(false));
  playerPlays(2, 0);
  act(() => player().onPosition(3, 0, false));
  expect(posts()).toEqual([LAST_PLAYED]);

  // Closed and opened again, it is saved again.
  fireEvent.click(screen.getByRole('link', { name: 'Riffbook' }));
  fireEvent.click(screen.getByRole('link', { name: 'Porch Steps' }));
  await screen.findByRole('heading', { name: 'Porch Steps' });
  await waitFor(() => expect(createSheet).toHaveBeenCalledTimes(2));
  soundsReady();
  playerPlays(0, 0);
  expect(posts()).toEqual([LAST_PLAYED, LAST_PLAYED]);
});

test('a failure to save last played shows nothing and does not stop the playing', async () => {
  answers['/api/tabs'] = json([porchTab]);
  answers[LAST_PLAYED] = status(500);
  await openPorchSteps();
  soundsReady();
  const row = () => screen.getByRole('link', { name: 'Porch Steps' }).closest('li')!;
  await waitFor(() => expect(row().textContent).toContain('Not played yet'));

  playerPlays(0, 0);
  await waitFor(() => expect(posts()).toEqual([LAST_PLAYED]));
  act(() => player().onPosition(1, 0, false));
  expect(screen.getByText('Bar 2 of 8')).toBeDefined();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(key('Pause')).toBeDefined();
  expect(row().textContent).toContain('Not played yet');
});

test('reports from a sheet that has been put away are dropped', async () => {
  await openPorchSteps();
  soundsReady();
  const old = player();

  fireEvent.click(screen.getByRole('link', { name: 'Riffbook' }));
  expect(sheet.destroy).toHaveBeenCalledTimes(1);
  act(() => {
    old.onPlaying(true);
    old.onPosition(3, 0, false);
    old.onHeld();
  });
  expect(screen.getByRole('main').textContent).toBe('No tab open.');
  expect(posts()).toEqual([]);
});
