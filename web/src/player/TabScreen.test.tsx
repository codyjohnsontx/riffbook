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
import type { Sheet } from './engine.ts';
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
    queueMicrotask(args[4] as () => void);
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

test('nothing that plays or does nothing is shown', async () => {
  await openPorchSteps();

  const tabScreen = within(screen.getByRole('main'));
  expect(tabScreen.getAllByRole('button').map((button) => button.textContent)).toEqual([
    'Export',
    'Prev bar',
    'Next bar',
    'Notes',
    'Sheet',
  ]);
  expect(tabScreen.queryByRole('slider')).toBeNull();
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
    queueMicrotask(args[5] as () => void);
    return sheet;
  });
  await openPorchSteps();

  expect((await screen.findByRole('alert')).textContent).toBe('The sheet could not be drawn.');
  // The notes display does not depend on the drawing.
  expect(notesRead()[0]).toBe('string 6 fret 0');
});

test('the message about a failed drawing goes once a later one succeeds', async () => {
  await openPorchSteps();
  const [, , , , onDrawn, onError] = createSheet.mock.calls[0];

  act(() => onError());
  expect(screen.getByRole('alert').textContent).toBe('The sheet could not be drawn.');
  act(() => onDrawn());
  expect(screen.queryByRole('alert')).toBeNull();
});

test('another track can be drawn after the first drawing failed', async () => {
  createSheet.mockImplementation((...args: unknown[]) => {
    queueMicrotask(args[5] as () => void);
    return sheet;
  });
  await openPorchSteps();
  expect((await screen.findByRole('alert')).textContent).toBe('The sheet could not be drawn.');
  expect(sheet.showTrack).not.toHaveBeenCalled();

  fireEvent.change(screen.getByRole('combobox', { name: 'Track' }), { target: { value: '1' } });
  expect(sheet.showTrack).toHaveBeenCalledExactlyOnceWith(1);

  const onDrawn = createSheet.mock.calls[0][4];
  act(() => onDrawn());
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
