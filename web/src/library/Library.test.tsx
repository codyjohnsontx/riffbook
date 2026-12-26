import { useEffect } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { GIVE_UP_AFTER_MS, SLOW_AFTER_MS } from '../app/api.ts';
import { App } from '../app/App.tsx';
import { applyLayout } from '../test-layout.ts';
import libraryStyles from './library.css?raw';
import { MAX_FILE_BYTES } from './tabs.ts';
import type { Tab } from './tabs.ts';

// The API is mocked at fetch. Each test says how it answers, by method and
// path, in the shapes the library API uses.
type Answer = (init?: RequestInit) => Response | Promise<Response>;
let answers: Record<string, Answer>;
const fetchMock = vi.fn<typeof fetch>(async (input, init) => answers[`${init?.method ?? 'GET'} ${String(input)}`](init));

const json = (status: number, body: unknown): Answer => () =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const status = (code: number): Answer => () => new Response(null, { status: code });
/** A refusal as the API writes it: problem details, with the reason in `detail`. */
const problem = (code: number, detail: string): Answer => () =>
  new Response(JSON.stringify({ type: 'about:blank', title: 'Problem', status: code, detail }), {
    status: code,
    headers: { 'Content-Type': 'application/problem+json' },
  });
const dropped: Answer = () => Promise.reject(new TypeError('Failed to fetch'));

/** A tab as GET /api/tabs sends it, with every field of the API's reply. */
function tab(fields: Partial<Tab> & { id: string; title: string }) {
  return {
    artist: null,
    instruments: 'Guitar',
    tunings: 'Standard',
    sourceFormat: 'gp5',
    isDraft: false,
    derivedFromTabId: null,
    createdAtUtc: '2026-12-01T10:00:00.123456Z',
    updatedAtUtc: '2026-12-01T10:00:00.123456Z',
    lastPlayedAtUtc: null,
    ...fields,
  };
}

const walk = tab({
  id: '019b4f0e-0000-7000-8000-000000000001',
  title: 'Two Bar Walk',
  artist: 'Riffbook Tests',
  instruments: 'Guitar, Bass',
  tunings: 'Dropped D, Standard',
});
const strum = tab({
  id: '019b4f0e-0000-7000-8000-000000000002',
  title: 'Island Strum',
  artist: 'Señor Uke',
  instruments: 'Ukulele',
  tunings: 'G C E A',
  sourceFormat: 'musicxml',
  isDraft: true,
  lastPlayedAtUtc: '2020-03-12T18:30:00Z',
});
const scale = tab({
  id: '019b4f0e-0000-7000-8000-000000000003',
  title: 'Slow Scale',
  instruments: 'Piano',
  tunings: '',
  sourceFormat: 'gp',
});

/** Goes to a path without a click, as the browser's Back and Forward keys do. */
let goTo: (path: string) => void;
let goBack: () => void;
let goForward: () => void;
function Navigation() {
  const navigate = useNavigate();
  useEffect(() => {
    goTo = (path) => void navigate(path);
    goBack = () => void navigate(-1);
    goForward = () => void navigate(1);
  });
  return null;
}

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Navigation />
      <App />
    </MemoryRouter>,
  );
}

/** Holds back the answer to a request until the test gives it. */
function answerLater(request: string) {
  let resolve!: (response: Response | Promise<Response>) => void;
  answers[request] = () => new Promise((done) => (resolve = done));
  return (answer: Answer) => act(async () => resolve(answer()));
}

/** Opens the library with these tabs and waits for the list. */
async function openLibrary(tabs: unknown[] = [walk, strum, scale], path = '/') {
  answers['GET /api/tabs'] = json(200, tabs);
  renderAt(path);
  await screen.findByText(tabs.length === 1 ? '1 tab' : `${tabs.length} tabs`);
}

/** The titles in the list, top to bottom. */
function titles() {
  const list = screen.queryByRole('list', { name: 'Tabs' });
  return list ? within(list).getAllByRole('link').map((link) => link.textContent) : [];
}
const row = (title: string) => within(screen.getByRole('link', { name: title }).closest('li')!);
/** The row at this place in the list, counted from 0, whatever it shows. */
const rowAt = (place: number) => within(within(screen.getByRole('list', { name: 'Tabs' })).getAllByRole('listitem')[place]);
const search = (text: string) => fireEvent.change(screen.getByRole('searchbox', { name: 'Search tabs' }), { target: { value: text } });
const key = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.click(key(name));
const calls = (method: string) => fetchMock.mock.calls.filter(([, init]) => (init?.method ?? 'GET') === method);

function pickFiles(...files: File[]) {
  fireEvent.change(screen.getByLabelText('Files to import'), { target: { files } });
}
const file = (name: string, size = 4) => new File([new Uint8Array(size)], name);
const imported = (title: string, audioRemoved = false) => json(201, { tab: tab({ id: title, title }), audioRemoved });
/** Answers the imports in this order. */
function answerImports(...inOrder: Answer[]) {
  answers['POST /api/tabs'] = (init) => inOrder.shift()!(init);
}
/** The files sent to the API, in order. */
const sentFiles = () => calls('POST').map(([, init]) => (init!.body as FormData).get('file') as File);
const alerts = () => screen.getAllByRole('alert').map((alert) => alert.textContent);

beforeEach(() => {
  answers = { 'GET /api/me': json(200, { email: 'player@example.com' }) };
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fetchMock.mockClear();
});

// ---- The list

test('each row shows the title, artist, instruments, tunings, format, last played and a draft mark', async () => {
  await openLibrary();

  expect(titles()).toEqual(['Two Bar Walk', 'Island Strum', 'Slow Scale']);
  expect(screen.getByRole('link', { name: 'Two Bar Walk' }).getAttribute('href')).toBe(`/tabs/${walk.id}`);
  expect(row('Two Bar Walk').getByText('Riffbook Tests')).toBeDefined();
  expect(row('Two Bar Walk').getByText('Guitar, Bass · Dropped D, Standard')).toBeDefined();
  expect(row('Two Bar Walk').getByText('GP5 · Not played yet')).toBeDefined();
  expect(row('Two Bar Walk').queryByText(/Draft/)).toBeNull();

  expect(row('Island Strum').getByText('Ukulele · G C E A')).toBeDefined();
  expect(row('Island Strum').getByText(/MusicXML · Played Mar 2020/)).toBeDefined();
  expect(row('Island Strum').getByText(/Draft/)).toBeDefined();

  // A tab without an artist has only its title on the first line, and one without a fretted instrument no tuning.
  expect(screen.getByRole('link', { name: 'Slow Scale' }).parentElement!.textContent).toBe('Slow Scale');
  expect(row('Slow Scale').getByText('Piano')).toBeDefined();
  expect(row('Slow Scale').getByText('GP · Not played yet')).toBeDefined();
});

test('the row of the open tab is marked as the current page, and no other', async () => {
  await openLibrary([walk, strum], `/tabs/${strum.id}`);

  expect(screen.getByRole('link', { name: 'Island Strum' }).getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('link', { name: 'Two Bar Walk' }).hasAttribute('aria-current')).toBe(false);
});

test('opening a row shows that tab, and the phone screen has a key back to the library', async () => {
  await openLibrary();

  fireEvent.click(screen.getByRole('link', { name: 'Two Bar Walk' }));
  expect(screen.getByLabelText('Transport')).toBeDefined();
  expect(screen.getByRole('link', { name: 'Two Bar Walk' }).getAttribute('aria-current')).toBe('page');

  fireEvent.click(within(screen.getByRole('navigation', { name: 'Back' })).getByRole('link', { name: 'Library' }));
  expect(screen.getByRole('main').textContent).toBe('No tab open.');
  expect(titles()).toHaveLength(3);
});

test('an empty library says so and points at Import', async () => {
  await openLibrary([]);

  expect(screen.getByText('No tabs yet.')).toBeDefined();
  expect(screen.getByText('Import a Guitar Pro, MusicXML or alphaTex file to start.')).toBeDefined();
  expect(screen.queryByRole('list', { name: 'Tabs' })).toBeNull();
});

test('a long title is kept whole in the link, for the layout to cut', async () => {
  const long = 'An etude for seven string guitar in an unusual tuning '.repeat(4).trim().slice(0, 200);
  await openLibrary([tab({ id: 'long', title: long })]);

  expect(screen.getByRole('link', { name: long })).toBeDefined();
  expect(key(`Rename or delete ${long}`)).toBeDefined();
});

test('pointing at a row shows its title and artist whole, however the layout cuts them', async () => {
  const long = 'An etude for seven string guitar in an unusual tuning '.repeat(4).trim().slice(0, 200);
  await openLibrary([tab({ id: 'long', title: long, artist: 'The Patient Players of Somewhere Far Away' }), scale]);

  expect(screen.getByTitle(`${long} · The Patient Players of Somewhere Far Away`)).toBe(
    screen.getByRole('link', { name: long }).parentElement,
  );
  expect(screen.getByTitle('Slow Scale')).toBe(screen.getByRole('link', { name: 'Slow Scale' }).parentElement);
});

test('500 tabs are all listed, and a search narrows them', async () => {
  const many = Array.from({ length: 500 }, (_, i) => tab({ id: `id-${i}`, title: `Exercise ${i + 1}` }));
  await openLibrary(many);

  expect(titles()).toHaveLength(500);

  search('exercise 49');
  expect(titles()).toHaveLength(15);
  search('exercise 499');
  expect(titles()).toEqual(['Exercise 499']);
  expect(screen.getByText('1 of 500 tabs')).toBeDefined();
});

test('a library left open past midnight counts the days from the new day', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 24, 23, 50));
  answers['GET /api/tabs'] = json(200, [{ ...walk, lastPlayedAtUtc: new Date(2026, 11, 24, 20, 0).toISOString() }]);
  renderAt('/');
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(row('Two Bar Walk').getByText('GP5 · Played today')).toBeDefined();

  await act(() => vi.advanceTimersByTimeAsync(15 * 60_000));

  expect(row('Two Bar Walk').getByText('GP5 · Played yesterday')).toBeDefined();
});

// ---- Search and the instrument filter

test('search finds words in the title or the artist, whatever their case or accents', async () => {
  await openLibrary();

  search('WALK two');
  expect(titles()).toEqual(['Two Bar Walk']);
  expect(screen.getByText('1 of 3 tabs')).toBeDefined();

  search('senor');
  expect(titles()).toEqual(['Island Strum']);

  search('  ');
  expect(titles()).toHaveLength(3);
});

test('a search with no result says so, and Show all tabs brings the list back', async () => {
  await openLibrary();
  press('Bass');
  search('polka');

  expect(screen.getByText('No tabs match.')).toBeDefined();
  expect(screen.getByText('0 of 3 tabs')).toBeDefined();
  expect(titles()).toEqual([]);

  press('Show all tabs');
  expect(titles()).toHaveLength(3);
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Two Bar Walk' }));
  expect((screen.getByRole('searchbox', { name: 'Search tabs' }) as HTMLInputElement).value).toBe('');
  expect(key('All').getAttribute('aria-pressed')).toBe('true');
});

test('the instrument filter offers All, Guitar, Bass and Ukulele, one lit at a time', async () => {
  await openLibrary();
  const filter = within(screen.getByRole('group', { name: 'Instrument' }));

  expect(filter.getAllByRole('button').map((button) => button.textContent)).toEqual(['All', 'Guitar', 'Bass', 'Ukulele']);
  expect(key('All').getAttribute('aria-pressed')).toBe('true');

  press('Ukulele');
  expect(titles()).toEqual(['Island Strum']);
  expect(key('Ukulele').getAttribute('aria-pressed')).toBe('true');
  expect(key('All').getAttribute('aria-pressed')).toBe('false');

  // A tab for two instruments shows under both.
  press('Bass');
  expect(titles()).toEqual(['Two Bar Walk']);
  press('Guitar');
  expect(titles()).toEqual(['Two Bar Walk']);

  // The piano tab has none of the three, so only All lists it.
  press('All');
  expect(titles()).toEqual(['Two Bar Walk', 'Island Strum', 'Slow Scale']);
});

test('the filter and the search narrow the list together', async () => {
  await openLibrary([walk, strum, tab({ id: 'w2', title: 'Walking Uke', instruments: 'Ukulele' })]);

  search('walk');
  expect(titles()).toEqual(['Two Bar Walk', 'Walking Uke']);
  press('Ukulele');
  expect(titles()).toEqual(['Walking Uke']);
});

// ---- Slow server, failed requests and a lost sign-in

test('a slow server shows the list as loading, then "Waking the server", then the tabs', async () => {
  vi.useFakeTimers();
  let answer!: (response: Response) => void;
  answers['GET /api/tabs'] = () => new Promise((resolve) => (answer = resolve));
  renderAt('/');
  await act(() => vi.advanceTimersByTimeAsync(0));

  expect(screen.getByText('Loading your tabs.')).toBeDefined();
  expect((key('Import') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole('status').textContent).toBe('');

  await act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS));
  expect(screen.getByRole('status').textContent).toBe('Waking the server. This can take about a minute.');

  await act(async () => answer(await json(200, [walk])()));
  expect(titles()).toEqual(['Two Bar Walk']);
  expect(screen.getByRole('status').textContent).toBe('');
  expect((key('Import') as HTMLButtonElement).disabled).toBe(false);
});

test('a library that cannot be loaded says so, and Try again loads it', async () => {
  answers['GET /api/tabs'] = status(500);
  renderAt('/');

  expect((await screen.findByRole('alert')).textContent).toBe('Riffbook could not load your tabs.');
  expect((key('Import') as HTMLButtonElement).disabled).toBe(true);

  answers['GET /api/tabs'] = json(200, [walk]);
  press('Try again');
  const link = await screen.findByRole('link', { name: 'Two Bar Walk' });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(document.activeElement).toBe(link);
});

test('a server that never wakes ends as a failed load, not an empty library', async () => {
  vi.useFakeTimers();
  answers['GET /api/tabs'] = status(503);
  renderAt('/');
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByRole('status').textContent).toMatch(/^Waking the server/);

  await act(() => vi.advanceTimersByTimeAsync(GIVE_UP_AFTER_MS));

  expect(screen.getByRole('alert').textContent).toBe('Riffbook could not load your tabs.');
  expect(screen.queryByText('No tabs yet.')).toBeNull();
});

test('an answer that is not a list of tabs counts as a failed load', async () => {
  answers['GET /api/tabs'] = json(200, [{ id: 'x', title: 'Half a tab' }]);
  renderAt('/');

  expect((await screen.findByRole('alert')).textContent).toBe('Riffbook could not load your tabs.');
});

test('a lost sign-in while loading the library goes to the sign-in screen', async () => {
  answers['GET /api/tabs'] = status(401);
  renderAt('/');

  expect(await screen.findByRole('link', { name: 'Sign in with Google' })).toBeDefined();
  expect(screen.queryByRole('complementary', { name: 'Library' })).toBeNull();
});

// ---- Rename

test('the row key opens a rename form on the title, and Save sends the new title', async () => {
  await openLibrary();
  answers[`PATCH /api/tabs/${walk.id}`] = json(200, { ...walk, title: 'Three Bar Walk' });

  press('Rename or delete Two Bar Walk');
  const field = screen.getByRole('textbox', { name: 'Title' }) as HTMLInputElement;
  expect(field.value).toBe('Two Bar Walk');
  expect(document.activeElement).toBe(field);

  fireEvent.change(field, { target: { value: '  Three Bar Walk ' } });
  press('Save');

  expect(await screen.findByRole('link', { name: 'Three Bar Walk' })).toBeDefined();
  expect(screen.queryByRole('textbox', { name: 'Title' })).toBeNull();
  expect(titles()).toEqual(['Three Bar Walk', 'Island Strum', 'Slow Scale']);
  expect(document.activeElement).toBe(key('Rename or delete Three Bar Walk'));

  const [[path, init]] = calls('PATCH');
  expect(path).toBe(`/api/tabs/${walk.id}`);
  expect(init?.body).toBe('{"title":"Three Bar Walk"}');
  expect(new Headers(init?.headers).get('X-Riffbook')).toBe('1');
});

test('Enter in the title field saves, like the Save key', async () => {
  await openLibrary();
  answers[`PATCH /api/tabs/${walk.id}`] = json(200, { ...walk, title: 'Walk' });

  press('Rename or delete Two Bar Walk');
  const field = screen.getByRole('textbox', { name: 'Title' });
  fireEvent.change(field, { target: { value: 'Walk' } });
  fireEvent.submit(field.closest('form')!);

  expect(await screen.findByRole('link', { name: 'Walk' })).toBeDefined();
});

test('Cancel and Escape leave the title as it was and send nothing', async () => {
  await openLibrary();

  press('Rename or delete Two Bar Walk');
  fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Something else' } });
  press('Cancel');
  expect(screen.getByRole('link', { name: 'Two Bar Walk' })).toBeDefined();
  expect(document.activeElement).toBe(key('Rename or delete Two Bar Walk'));

  press('Rename or delete Two Bar Walk');
  const field = screen.getByRole('textbox', { name: 'Title' }) as HTMLInputElement;
  expect(field.value).toBe('Two Bar Walk');
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(screen.queryByRole('textbox', { name: 'Title' })).toBeNull();

  expect(calls('PATCH')).toHaveLength(0);
});

test('an empty title is refused before it is sent, and an unchanged one just closes the form', async () => {
  await openLibrary();

  press('Rename or delete Two Bar Walk');
  fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: '   ' } });
  press('Save');
  expect(screen.getByRole('alert').textContent).toBe('The title cannot be empty.');

  fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Two Bar Walk' } });
  press('Save');
  expect(screen.queryByRole('textbox', { name: 'Title' })).toBeNull();
  expect(calls('PATCH')).toHaveLength(0);
});

test('a rename the API refuses shows its reason and keeps the form open', async () => {
  await openLibrary();
  answers[`PATCH /api/tabs/${walk.id}`] = problem(400, 'The title and the artist can have at most 200 characters.');

  press('Rename or delete Two Bar Walk');
  fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Longer' } });
  press('Save');

  expect((await screen.findByRole('alert')).textContent).toBe('The title and the artist can have at most 200 characters.');
  expect((screen.getByRole('textbox', { name: 'Title' }) as HTMLInputElement).value).toBe('Longer');
  expect((key('Save') as HTMLButtonElement).disabled).toBe(false);
});

test('a rename that fails without a reason says so and can be tried again', async () => {
  await openLibrary();
  answers[`PATCH /api/tabs/${walk.id}`] = dropped;

  press('Rename or delete Two Bar Walk');
  fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Walk' } });
  press('Save');
  expect((await screen.findByRole('alert')).textContent).toBe('Riffbook could not rename the tab. Try again.');

  answers[`PATCH /api/tabs/${walk.id}`] = json(200, { ...walk, title: 'Walk' });
  press('Save');
  expect(await screen.findByRole('link', { name: 'Walk' })).toBeDefined();
});

test('a lost sign-in while renaming goes to the sign-in screen', async () => {
  await openLibrary();
  answers[`PATCH /api/tabs/${walk.id}`] = status(401);

  press('Rename or delete Two Bar Walk');
  fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Walk' } });
  press('Save');

  expect(await screen.findByRole('link', { name: 'Sign in with Google' })).toBeDefined();
});

test('a slow rename leaves the focus where the person has put it', async () => {
  await openLibrary();
  const answer = answerLater(`PATCH /api/tabs/${walk.id}`);

  press('Rename or delete Two Bar Walk');
  fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Walk' } });
  press('Save');
  const searchBox = screen.getByRole('searchbox', { name: 'Search tabs' });
  searchBox.focus();
  await answer(json(200, { ...walk, title: 'Walk' }));

  expect(screen.getByRole('link', { name: 'Walk' })).toBeDefined();
  expect(document.activeElement).toBe(searchBox);
});

test('a failed rename puts the keyboard back in the title, where Escape closes the form', async () => {
  await openLibrary();
  const answer = answerLater(`PATCH /api/tabs/${walk.id}`);

  press('Rename or delete Two Bar Walk');
  const field = screen.getByRole('textbox', { name: 'Title' });
  fireEvent.change(field, { target: { value: 'Walk' } });
  press('Save');
  // A browser takes the focus from a control that becomes disabled; jsdom does not.
  field.blur();
  await answer(status(500));

  expect(document.activeElement).toBe(field);
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(screen.queryByRole('textbox', { name: 'Title' })).toBeNull();
});

test('a rename that no longer matches the search moves the keyboard to the row in its place', async () => {
  await openLibrary([walk, tab({ id: 'w2', title: 'Two Step' })]);
  answers[`PATCH /api/tabs/${walk.id}`] = json(200, { ...walk, title: 'Walk' });
  search('two');

  press('Rename or delete Two Bar Walk');
  fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Walk' } });
  press('Save');

  expect(await screen.findByText('1 of 2 tabs')).toBeDefined();
  expect(titles()).toEqual(['Two Step']);
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Two Step' }));
});

test('a rename that fails after a search would hide its row still shows the reason and the typed title', async () => {
  await openLibrary();
  const answer = answerLater(`PATCH /api/tabs/${walk.id}`);

  press('Rename or delete Two Bar Walk');
  fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Walk' } });
  press('Save');
  search('island');
  await answer(status(500));

  expect(screen.getByRole('alert').textContent).toBe('Riffbook could not rename the tab. Try again.');
  expect((screen.getByRole('textbox', { name: 'Title' }) as HTMLInputElement).value).toBe('Walk');

  // The row stays while it is still being worked on, and goes once the form is closed.
  press('Delete');
  expect(screen.getByRole('alertdialog', { name: 'Delete “Two Bar Walk”?' })).toBeDefined();
  press('Keep');
  expect(titles()).toEqual(['Island Strum']);
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Island Strum' }));
});

// ---- Delete

test('Delete asks first, says it cannot be undone, and Keep deletes nothing', async () => {
  await openLibrary();

  press('Rename or delete Two Bar Walk');
  press('Delete');

  const question = screen.getByRole('alertdialog', { name: 'Delete “Two Bar Walk”?' });
  expect(question.textContent).toContain('This cannot be undone.');
  expect(document.activeElement).toBe(key('Keep'));
  expect(calls('DELETE')).toHaveLength(0);

  press('Keep');
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(titles()).toHaveLength(3);
  expect(document.activeElement).toBe(key('Rename or delete Two Bar Walk'));
  expect(calls('DELETE')).toHaveLength(0);
});

test('confirming deletes the tab on the API and takes its row away', async () => {
  await openLibrary();
  answers[`DELETE /api/tabs/${walk.id}`] = status(204);

  press('Rename or delete Two Bar Walk');
  press('Delete');
  press('Delete');

  expect(await screen.findByText('2 tabs')).toBeDefined();
  expect(titles()).toEqual(['Island Strum', 'Slow Scale']);
  // The keyboard moves on to the row that took its place.
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Island Strum' }));

  const [[path, init]] = calls('DELETE');
  expect(path).toBe(`/api/tabs/${walk.id}`);
  expect(new Headers(init?.headers).get('X-Riffbook')).toBe('1');
});

test('deleting the last tab leaves the empty library, with the keyboard in the search box', async () => {
  await openLibrary([walk]);
  answers[`DELETE /api/tabs/${walk.id}`] = status(204);

  press('Rename or delete Two Bar Walk');
  press('Delete');
  press('Delete');

  expect(await screen.findByText('No tabs yet.')).toBeDefined();
  expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Search tabs' }));
});

test('deleting the open tab closes it', async () => {
  await openLibrary([walk, strum], `/tabs/${walk.id}`);
  answers[`DELETE /api/tabs/${walk.id}`] = status(204);
  expect(screen.getByLabelText('Transport')).toBeDefined();

  press('Rename or delete Two Bar Walk');
  press('Delete');
  press('Delete');

  expect(await screen.findByText('1 tab')).toBeDefined();
  expect(screen.getByRole('main').textContent).toBe('No tab open.');
});

test('Back after the open tab is deleted does not open it again', async () => {
  await openLibrary([walk, strum]);
  answers[`DELETE /api/tabs/${walk.id}`] = status(204);
  fireEvent.click(screen.getByRole('link', { name: 'Two Bar Walk' }));
  expect(screen.getByLabelText('Transport')).toBeDefined();

  press('Rename or delete Two Bar Walk');
  press('Delete');
  press('Delete');
  expect(await screen.findByText('1 tab')).toBeDefined();
  await act(async () => goBack());

  expect(screen.queryByLabelText('Transport')).toBeNull();
  expect(screen.getByRole('main').textContent).toBe('No tab open.');
});

test('Back and Forward do not open a tab that was deleted from the library screen', async () => {
  await openLibrary([walk, strum]);
  answers[`DELETE /api/tabs/${walk.id}`] = status(204);
  fireEvent.click(screen.getByRole('link', { name: 'Two Bar Walk' }));
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Back' })).getByRole('link', { name: 'Library' }));

  press('Rename or delete Two Bar Walk');
  press('Delete');
  press('Delete');
  expect(await screen.findByText('1 tab')).toBeDefined();
  await act(async () => goBack());
  expect(screen.queryByLabelText('Transport')).toBeNull();
  expect(screen.getByRole('main').textContent).toBe('No tab open.');

  await act(async () => goForward());
  expect(screen.queryByLabelText('Transport')).toBeNull();
});

test('Back past another open tab does not open a deleted one', async () => {
  await openLibrary([walk, strum]);
  answers[`DELETE /api/tabs/${walk.id}`] = status(204);
  fireEvent.click(screen.getByRole('link', { name: 'Two Bar Walk' }));
  fireEvent.click(screen.getByRole('link', { name: 'Island Strum' }));

  press('Rename or delete Two Bar Walk');
  press('Delete');
  press('Delete');
  expect(await screen.findByText('1 tab')).toBeDefined();
  expect(screen.getByLabelText('Transport')).toBeDefined();
  await act(async () => goBack());

  expect(screen.queryByLabelText('Transport')).toBeNull();
  expect(screen.getByRole('main').textContent).toBe('No tab open.');
});

test('a delete that fails says so and keeps the row', async () => {
  await openLibrary();
  answers[`DELETE /api/tabs/${walk.id}`] = status(500);

  press('Rename or delete Two Bar Walk');
  press('Delete');
  press('Delete');

  expect((await screen.findByRole('alert')).textContent).toBe('Riffbook could not delete the tab. Try again.');
  expect(screen.getByRole('alertdialog', { name: 'Delete “Two Bar Walk”?' })).toBeDefined();

  press('Keep');
  expect(titles()).toHaveLength(3);
});

test('a failed delete puts the keyboard back on Keep', async () => {
  await openLibrary();
  const answer = answerLater(`DELETE /api/tabs/${walk.id}`);

  press('Rename or delete Two Bar Walk');
  press('Delete');
  press('Delete');
  // A browser takes the focus from a control that becomes disabled; jsdom does not.
  key('Keep').blur();
  await answer(status(500));

  expect(document.activeElement).toBe(key('Keep'));
});

test('a delete that fails after the filter would hide its row still says so, until Keep', async () => {
  await openLibrary();
  const answer = answerLater(`DELETE /api/tabs/${walk.id}`);

  press('Rename or delete Two Bar Walk');
  press('Delete');
  press('Delete');
  press('Ukulele');
  expect(key('Deleting')).toBeDefined();
  await answer(status(500));

  expect(screen.getByRole('alert').textContent).toBe('Riffbook could not delete the tab. Try again.');
  press('Keep');
  expect(titles()).toEqual(['Island Strum']);
});

test('a slow delete leaves the focus where the person has put it', async () => {
  await openLibrary();
  const answer = answerLater(`DELETE /api/tabs/${walk.id}`);

  press('Rename or delete Two Bar Walk');
  press('Delete');
  press('Delete');
  key('Bass').focus();
  await answer(status(204));

  expect(titles()).toEqual(['Island Strum', 'Slow Scale']);
  expect(document.activeElement).toBe(key('Bass'));
});

test('a tab opened while another is being deleted stays open', async () => {
  await openLibrary([walk, strum], `/tabs/${walk.id}`);
  const answer = answerLater(`DELETE /api/tabs/${walk.id}`);

  press('Rename or delete Two Bar Walk');
  press('Delete');
  press('Delete');
  fireEvent.click(screen.getByRole('link', { name: 'Island Strum' }));
  await answer(status(204));

  expect(titles()).toEqual(['Island Strum']);
  expect(screen.getByRole('link', { name: 'Island Strum' }).getAttribute('aria-current')).toBe('page');
  expect(screen.getByLabelText('Transport')).toBeDefined();
});

test('a tab that is opened while it is being deleted is closed', async () => {
  await openLibrary([walk, strum]);
  const answer = answerLater(`DELETE /api/tabs/${walk.id}`);

  press('Rename or delete Two Bar Walk');
  press('Delete');
  press('Delete');
  act(() => goTo(`/tabs/${walk.id}`));
  expect(screen.getByLabelText('Transport')).toBeDefined();
  await answer(status(204));

  expect(screen.getByRole('main').textContent).toBe('No tab open.');
});

test('a tab imported during a delete does not shift the row that gets the focus', async () => {
  await openLibrary();
  const answer = answerLater(`DELETE /api/tabs/${walk.id}`);
  const answerImport = answerLater('POST /api/tabs');
  pickFiles(file('new-riff.gp5'));

  press('Rename or delete Two Bar Walk');
  press('Delete');
  press('Delete');
  await answerImport(imported('New Riff'));
  await answer(status(204));

  expect(titles()).toEqual(['New Riff', 'Island Strum', 'Slow Scale']);
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Island Strum' }));
});

const chords = tab({ id: '019b4f0e-0000-7000-8000-000000000004', title: 'Campfire Chords' });
/** A browser takes the focus from a key that is disabled while its request runs; jsdom leaves it where it was. */
const leaveFocus = () => (document.activeElement as HTMLElement).blur();

test('a row that is being renamed does not shift the row that gets the focus after a delete', async () => {
  await openLibrary([walk, strum, scale, chords]);
  answers[`DELETE /api/tabs/${strum.id}`] = status(204);

  press('Rename or delete Two Bar Walk');
  press('Rename or delete Island Strum');
  fireEvent.click(rowAt(1).getByRole('button', { name: 'Delete' }));
  fireEvent.click(rowAt(1).getByRole('button', { name: 'Delete' }));
  leaveFocus();

  expect(await screen.findByText('3 tabs')).toBeDefined();
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Slow Scale' }));
});

test('after a delete the keyboard goes into the title of a row that is being renamed', async () => {
  await openLibrary();
  answers[`DELETE /api/tabs/${walk.id}`] = status(204);

  press('Rename or delete Island Strum');
  press('Rename or delete Two Bar Walk');
  fireEvent.click(rowAt(0).getByRole('button', { name: 'Delete' }));
  fireEvent.click(rowAt(0).getByRole('button', { name: 'Delete' }));
  leaveFocus();

  expect(await screen.findByText('2 tabs')).toBeDefined();
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Title' }));
});

test('after a delete the keyboard goes to Keep on a row that is asking before it deletes', async () => {
  await openLibrary();
  answers[`DELETE /api/tabs/${walk.id}`] = status(204);

  press('Rename or delete Island Strum');
  press('Delete');
  press('Rename or delete Two Bar Walk');
  fireEvent.click(rowAt(0).getByRole('button', { name: 'Delete' }));
  fireEvent.click(rowAt(0).getByRole('button', { name: 'Delete' }));
  leaveFocus();

  expect(await screen.findByText('2 tabs')).toBeDefined();
  expect(document.activeElement).toBe(key('Keep'));
});

test('a tab that is already gone on the API counts as deleted', async () => {
  await openLibrary();
  answers[`DELETE /api/tabs/${walk.id}`] = problem(404, 'There is no such tab.');

  press('Rename or delete Two Bar Walk');
  press('Delete');
  press('Delete');

  expect(await screen.findByText('2 tabs')).toBeDefined();
  expect(titles()).toEqual(['Island Strum', 'Slow Scale']);
});

// ---- Import

test('Import opens the file picker, which takes several files of any kind', async () => {
  await openLibrary();
  const picker = screen.getByLabelText('Files to import') as HTMLInputElement;
  const opened = vi.spyOn(picker, 'click');

  press('Import');

  expect(opened).toHaveBeenCalledTimes(1);
  expect(picker.type).toBe('file');
  expect(picker.multiple).toBe(true);
});

test('an imported file is sent to the API, named while it is under way, then listed first', async () => {
  await openLibrary();
  const answer = answerLater('POST /api/tabs');

  pickFiles(file('new-riff.gp5', 2048));

  const [[path, init]] = calls('POST');
  expect(path).toBe('/api/tabs');
  expect(new Headers(init?.headers).get('X-Riffbook')).toBe('1');
  expect(sentFiles()[0].name).toBe('new-riff.gp5');
  expect(sentFiles()[0].size).toBe(2048);
  expect(screen.getByText('new-riff.gp5').parentElement!.textContent).toBe('Importing new-riff.gp5');
  expect((key('Import') as HTMLButtonElement).disabled).toBe(true);

  await answer(imported('New Riff'));

  expect(screen.getByText('new-riff.gp5').parentElement!.textContent).toBe('new-riff.gp5Imported.');
  expect(titles()).toEqual(['New Riff', 'Two Bar Walk', 'Island Strum', 'Slow Scale']);
  expect(screen.getByText('4 tabs')).toBeDefined();
  expect((key('Import') as HTMLButtonElement).disabled).toBe(false);

  press('Close');
  expect(screen.queryByText('new-riff.gp5')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'New Riff' }));
});

test('an import leaves the search and the instrument filter as they are', async () => {
  await openLibrary();
  const answer = answerLater('POST /api/tabs');

  pickFiles(file('new-riff.gp5'));
  search('wal');
  press('Bass');
  await answer(imported('New Riff'));

  expect(screen.getByText('Imported.')).toBeDefined();
  expect((screen.getByRole('searchbox', { name: 'Search tabs' }) as HTMLInputElement).value).toBe('wal');
  expect(key('Bass').getAttribute('aria-pressed')).toBe('true');
  expect(titles()).toEqual(['Two Bar Walk']);
  expect(screen.getByText('1 of 4 tabs')).toBeDefined();
});

test('a slow import is not taken for a sleeping server, and has five minutes', async () => {
  await openLibrary();
  answers['POST /api/tabs'] = (init) =>
    new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('aborted'))));
  vi.useFakeTimers();

  pickFiles(file('big.gp'));
  await act(() => vi.advanceTimersByTimeAsync(5 * 60_000 - 1));
  expect(screen.getByText('big.gp').parentElement!.textContent).toBe('Importing big.gp');
  expect(screen.getByRole('status').textContent).toBe('');

  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(alerts()).toEqual(['big.gpThe server did not answer. Try again.']);
});

test('a Guitar Pro file with audio is imported, and the person is told the audio was not saved', async () => {
  await openLibrary();
  answerImports(imported('With Backing', true));

  pickFiles(file('with-backing.gp'));

  expect(await screen.findByText('Imported. The audio in the file was not saved.')).toBeDefined();
  expect(screen.getByRole('link', { name: 'With Backing' })).toBeDefined();
});

test('a file the API refuses shows the reason the API gave', async () => {
  await openLibrary();
  answerImports(problem(422, 'Riffbook reads .gp3, .gp4, .gp5, .gpx, .gp, .musicxml, .xml, .mxl and .alphatex files.'));

  pickFiles(file('lyrics.txt'));

  expect((await screen.findByRole('alert')).textContent).toBe(
    'lyrics.txtRiffbook reads .gp3, .gp4, .gp5, .gpx, .gp, .musicxml, .xml, .mxl and .alphatex files.',
  );
  expect(titles()).toHaveLength(3);
});

test('a file over 10 MB is refused with the limit, without being sent', async () => {
  await openLibrary();

  pickFiles(file('whole-album.gp', MAX_FILE_BYTES + 1));

  expect((await screen.findByRole('alert')).textContent).toBe('whole-album.gpThe file is larger than 10 MB.');
  expect(calls('POST')).toHaveLength(0);
});

test('a file of exactly 10 MB is sent, and the limit the API or a gateway gives is shown', async () => {
  await openLibrary();
  // A gateway in front of the API refuses with a bare 413.
  answerImports(problem(413, 'The file is larger than 10 MB without its audio.'), status(413));

  pickFiles(file('just-fits.gp', MAX_FILE_BYTES), file('behind-a-gateway.gp'));

  await screen.findByRole('button', { name: 'Close' });
  expect(alerts()).toEqual([
    'just-fits.gpThe file is larger than 10 MB without its audio.',
    'behind-a-gateway.gpThe file is larger than 10 MB.',
  ]);
});

test('several files are imported one after the other, each with its own result', async () => {
  await openLibrary();
  const first = answerLater('POST /api/tabs');

  pickFiles(file('first.gp5'), file('broken.gp5'), file('third.musicxml'));

  expect(calls('POST')).toHaveLength(1);
  expect(screen.getByText('first.gp5').parentElement!.textContent).toBe('Importing first.gp5, 1 of 3');
  const second = answerLater('POST /api/tabs');
  await first(imported('First'));

  expect(calls('POST')).toHaveLength(2);
  expect(screen.getByText('broken.gp5').parentElement!.textContent).toBe('Importing broken.gp5, 2 of 3');
  expect(screen.getByText('first.gp5')).toBeDefined();
  const third = answerLater('POST /api/tabs');
  await second(problem(422, 'The file is damaged or is not a tab Riffbook can read.'));
  await third(imported('Third'));

  expect(sentFiles().map((sent) => sent.name)).toEqual(['first.gp5', 'broken.gp5', 'third.musicxml']);
  expect(titles()).toEqual(['Third', 'First', 'Two Bar Walk', 'Island Strum', 'Slow Scale']);
  expect(alerts()).toEqual(['broken.gp5The file is damaged or is not a tab Riffbook can read.']);
  expect(key('Close')).toBeDefined();
});

/** What the layout does with the library while an import report may be open in it. */
function reportLayout() {
  const style = (part: string) => {
    const found = document.querySelector(part);
    return found && getComputedStyle(found);
  };
  return {
    // The list may shrink to nothing, or keeps room for rows of its own.
    listMayShrink: style('.library-list')!.minHeight === '0px',
    // The report gives way to the list, or keeps the height of what it holds.
    reportGivesWay: style('.import-report')?.flexShrink === '1',
    reportAtMost: style('.import-report')?.maxHeight,
    // A library too low for both scrolls, or leaves that to the page.
    libraryScrolls: style('.library')!.overflowY === 'auto',
  };
}

test.each([
  [1280, 720],
  [1366, 768],
  [1440, 900],
])('on a %i by %i screen the list keeps room under an open import report, which gives way once it is finished', async (width, height) => {
  applyLayout(libraryStyles, width, height);
  await openLibrary();
  expect(reportLayout()).toEqual({ listMayShrink: true, reportGivesWay: false, reportAtMost: undefined, libraryScrolls: false });

  const first = answerLater('POST /api/tabs');
  pickFiles(file('first.gp5'), file('notes.txt'), file('third.musicxml'));
  // Under way: the report is as high as the line that names the file, and the library scrolls if it must.
  expect(reportLayout()).toEqual({ listMayShrink: false, reportGivesWay: false, reportAtMost: '45%', libraryScrolls: true });

  answerImports(problem(422, 'Riffbook reads .gp3, .gp4, .gp5, .gpx, .gp, .musicxml, .xml, .mxl and .alphatex files.'), imported('Third'));
  await first(imported('First'));
  await screen.findByRole('button', { name: 'Close' });
  expect(reportLayout()).toEqual({ listMayShrink: false, reportGivesWay: true, reportAtMost: '45%', libraryScrolls: true });

  press('Close');
  expect(reportLayout()).toEqual({ listMayShrink: true, reportGivesWay: false, reportAtMost: undefined, libraryScrolls: false });
});

test.each([
  [390, 844],
  [360, 740],
  // A phone held sideways gets the phone layout too.
  [844, 390],
])('on a %i by %i screen a long import report takes at most part of the screen, and the page scrolls', async (width, height) => {
  applyLayout(libraryStyles, width, height);
  await openLibrary();
  answerImports(imported('First'), problem(422, 'The file is damaged or is not a tab Riffbook can read.'), imported('Third'));

  pickFiles(file('first.gp5'), file('broken.gp5'), file('third.musicxml'));
  await screen.findByRole('button', { name: 'Close' });

  // 45dvh, which jsdom works out from the height of its own window.
  const partOfTheScreen = `${(45 * window.innerHeight) / 100}px`;
  expect(reportLayout()).toEqual({ listMayShrink: false, reportGivesWay: false, reportAtMost: partOfTheScreen, libraryScrolls: false });
});

test('an import the server never answers says so', async () => {
  await openLibrary();
  answerImports(dropped, status(502));

  pickFiles(file('first.gp5'), file('second.gp5'));

  await screen.findByRole('button', { name: 'Close' });
  expect(alerts()).toEqual([
    'first.gp5The server did not answer. Try again.',
    'second.gp5The server did not answer. Try again.',
  ]);
});

test('an import that fails without a reason, or answers with something else than a tab, says so', async () => {
  await openLibrary();
  answerImports(status(500), json(201, { saved: true }), status(200));

  pickFiles(file('first.gp5'), file('second.gp5'), file('third.gp5'));

  await screen.findByRole('button', { name: 'Close' });
  expect(alerts()).toEqual([
    'first.gp5Riffbook could not import this file.',
    'second.gp5Riffbook could not import this file.',
    'third.gp5Riffbook could not import this file.',
  ]);
  expect(titles()).toHaveLength(3);
});

test('a lost sign-in while importing goes to the sign-in screen and sends no more files', async () => {
  await openLibrary();
  answerImports(status(401));

  pickFiles(file('first.gp5'), file('second.gp5'));

  expect(await screen.findByRole('link', { name: 'Sign in with Google' })).toBeDefined();
  expect(calls('POST')).toHaveLength(1);
});

test('leaving the library stops the upload under way', async () => {
  await openLibrary();
  answers['POST /api/auth/logout'] = status(204);
  answerLater('POST /api/tabs');

  pickFiles(file('first.gp5'));
  const { signal } = calls('POST')[0][1]!;
  expect(signal!.aborted).toBe(false);
  press('Sign out');

  expect(await screen.findByRole('link', { name: 'Sign in with Google' })).toBeDefined();
  expect(signal!.aborted).toBe(true);
});
