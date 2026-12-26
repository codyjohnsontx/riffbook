import * as alphaTab from '@coderline/alphatab';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { TabFile } from '../app/api.ts';
import lookStyles from '../look/look.css?raw';
import tokens from '../look/tokens.css?raw';
import { applyLayout } from '../test-layout.ts';
import { createCursorNotes } from './cursorNotes.ts';
import { readScore } from './engine.ts';
import type { Sheet, SheetEvents } from './engine.ts';
import fourToEight from './fixtures/four-to-eight.alphatex?raw';
import porchSteps from './fixtures/porch-steps.alphatex?raw';
import fretboardStyles from './fretboard.css?raw';
import { cursorInWords, Fretboard } from './Fretboard.tsx';
import { trackInfos } from './notes.ts';
import type { NoteMark, TrackInfo } from './notes.ts';
import { TabView } from './TabView.tsx';

alphaTab.Logger.logLevel = alphaTab.LogLevel.None;

// alphaTab cannot draw or play in the test environment, so the sheet is a
// stand-in. Reading the files is alphaTab's own.
const sheet = {
  showTrack: vi.fn<Sheet['showTrack']>(),
  barRect: vi.fn<Sheet['barRect']>((bar) => ({ x: (bar % 4) * 100, y: Math.floor(bar / 4) * 80, width: 100, height: 80 })),
  barAt: vi.fn<Sheet['barAt']>(() => null),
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

const text = (alphaTex: string) => new TextEncoder().encode(alphaTex);
const tracksOf = (alphaTex: string) => trackInfos(readScore(text(alphaTex), 'alphatex'));
// Porch Steps: a guitar, a bass and a piano. Four to Eight: a ukulele, a five-string bass, and guitars of seven and eight strings.
const [guitar, bass, keys] = tracksOf(porchSteps);
const [ukulele, fiveString, sevenString, eightString] = tracksOf(fourToEight);

const note = (string: number, fret: number, more: Partial<NoteMark> = {}): NoteMark => ({
  string,
  fret,
  dead: false,
  tied: false,
  ...more,
});

const neck = () => document.querySelector<HTMLElement>('.fretboard-neck')!;
const stringNames = () => [...neck().querySelectorAll('.fretboard-string')].map((label) => label.textContent);
const fretNumbers = () => [...neck().querySelectorAll('.fretboard-number')].map((number) => number.textContent);
/** The places lit on the neck, each with the note lettered on it. */
const lit = () =>
  [...neck().querySelectorAll<HTMLElement>('.fretboard-lit.on')].map(
    (place) =>
      `${place.dataset.place} ${place.dataset.name}${place.classList.contains('dead') ? ' muted' : ''}${place.classList.contains('tied') ? ' held' : ''}`,
  );
/** The notes of the shape drawn on the neck, as string:fret and the note, with the root marked. */
const dots = () =>
  [...neck().querySelectorAll<HTMLElement>('.fretboard-dot')].map(
    (dot) => `${dot.style.gridRowStart}:${Number(dot.style.gridColumnStart) - 2} ${dot.textContent}${dot.classList.contains('root') ? ' root' : ''}`,
  );
const cursorWords = () => screen.getByText(/^At the cursor:/).textContent;

function showShape(name: string) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Shape' }), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Show the shape' }));
}

describe('the fretboard display', () => {
  function show(track: TrackInfo, cursor = createCursorNotes()) {
    const shown = render(<Fretboard track={track} cursor={cursor} />);
    return { cursor, ...shown };
  }

  test('the neck has a row for each string of the track, highest first, and a column for each fret from the open strings', () => {
    show(guitar);

    expect(stringNames()).toEqual(['1 E', '2 B', '3 G', '4 D', '5 A', '6 E']);
    expect(fretNumbers()).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']);
    expect(neck().querySelectorAll('.fretboard-lit').length).toBe(6 * 13);
    expect(lit()).toEqual([]);
    // The drawing is for the eye; a screen reader is given words.
    expect(neck().getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByRole('region', { name: 'Fretboard' })).toBeDefined();
  });

  test('a bass, a ukulele and guitars of seven and eight strings have their own strings', () => {
    const { rerender } = show(bass);
    expect(stringNames()).toEqual(['1 G', '2 D', '3 A', '4 E']);

    const cursor = createCursorNotes();
    rerender(<Fretboard track={ukulele} cursor={cursor} />);
    expect(stringNames()).toEqual(['1 A', '2 E', '3 C', '4 G']);
    // The fourth string of a ukulele is tuned above its third: its open note is G, and its second fret is A.
    cursor.report([note(4, 2), note(3, 0)]);
    expect(lit()).toEqual(['3:0 C', '4:2 A']);

    rerender(<Fretboard track={fiveString} cursor={cursor} />);
    expect(stringNames()).toEqual(['1 G', '2 D', '3 A', '4 E', '5 B']);
    rerender(<Fretboard track={sevenString} cursor={cursor} />);
    expect(stringNames()).toEqual(['1 E', '2 B', '3 G', '4 D', '5 A', '6 E', '7 B']);
    cursor.report([note(7, 3)]);
    expect(lit()).toEqual(['7:3 D']);
    rerender(<Fretboard track={eightString} cursor={cursor} />);
    expect(stringNames().at(-1)).toBe('8 F#');
    expect(neck().querySelectorAll('.fretboard-lit').length).toBe(8 * 13);
  });

  test('the neck reaches the highest fret the track plays', () => {
    show(tracksOf('17.1.4 15.1 3.6 0.6')[0]);

    expect(fretNumbers().at(-1)).toBe('17');
  });

  test('the neck stops at fret 36, however high a damaged file says a note is', () => {
    const { cursor } = show({ ...guitar, highestFret: 400 });

    expect(fretNumbers().at(-1)).toBe('36');
    expect(neck().querySelectorAll('.fretboard-lit').length).toBe(6 * 37);
    // A note past the end of the neck has no place to light.
    cursor.report([note(1, 36), note(2, 400)]);
    expect(lit()).toEqual(['1:36 E']);
  });

  test('the notes the player reports are lit, lettered with their note, and the ones before go out', () => {
    const { cursor } = show(guitar);

    cursor.report([note(5, 2), note(6, 0)]);
    expect(lit()).toEqual(['5:2 B', '6:0 E']);
    expect(cursorWords()).toBe('At the cursor: string 6 open E, string 5 fret 2 B');

    cursor.report([note(1, 12)]);
    expect(lit()).toEqual(['1:12 E']);
    expect(cursorWords()).toBe('At the cursor: string 1 fret 12 E');

    // A rest.
    cursor.report([]);
    expect(lit()).toEqual([]);
    expect(cursorWords()).toBe('At the cursor: no notes');
  });

  test('the notes are lit as they are reported, without the display being drawn again', () => {
    const drawn = vi.fn();
    const cursor = createCursorNotes();
    render(
      <Profiler id="fretboard" onRender={drawn}>
        <Fretboard track={guitar} cursor={cursor} />
      </Profiler>,
    );
    const drawings = drawn.mock.calls.length;

    // Not wrapped in act: nothing waits for React.
    cursor.report([note(3, 0), note(4, 2)]);
    expect(lit()).toEqual(['3:0 G', '4:2 E']);
    cursor.report([note(4, 4)]);
    expect(lit()).toEqual(['4:4 F#']);
    expect(drawn.mock.calls.length).toBe(drawings);
  });

  test('a muted note is an X, and a note held over from the one before is marked as held', () => {
    const { cursor } = show(guitar);

    cursor.report([note(5, 0, { dead: true }), note(6, 3, { tied: true })]);
    expect(lit()).toEqual(['5:0 A muted', '6:3 G held']);
    expect(cursorWords()).toBe('At the cursor: string 6 fret 3 G held, string 5 muted');
  });

  test('a note struck again on the same place shows its strike again', () => {
    const { cursor } = show(guitar);
    const strikes = () => neck().querySelector('.fretboard-lit.on')!.classList.contains('again');

    cursor.report([note(6, 0)]);
    const first = strikes();
    cursor.report([note(6, 0)]);
    expect(strikes()).toBe(!first);
    cursor.report([note(6, 0)]);
    expect(strikes()).toBe(first);
  });

  test('a fretboard shown later lights the notes the cursor is already on', () => {
    const cursor = createCursorNotes();
    cursor.report([note(2, 1)]);
    show(guitar, cursor);

    expect(lit()).toEqual(['2:1 C']);
    expect(cursorWords()).toBe('At the cursor: string 2 fret 1 C');
  });

  test('a fretboard that has been put away is told nothing more', () => {
    const { cursor, unmount } = show(guitar);
    cursor.report([note(2, 1)]);
    unmount();

    expect(() => cursor.report([note(1, 0)])).not.toThrow();
  });

  test('another track lights the notes reported for it on its own strings', () => {
    const { cursor, rerender } = show(guitar);
    cursor.report([note(4, 3)]);
    expect(lit()).toEqual(['4:3 F']);

    cursor.report([]);
    rerender(<Fretboard track={bass} cursor={cursor} />);
    expect(lit()).toEqual([]);
    cursor.report([note(4, 3)]);
    expect(lit()).toEqual(['4:3 G']);
    // A string the track does not have is not lit.
    cursor.report([note(6, 0), note(1, 2)]);
    expect(lit()).toEqual(['1:2 A']);
  });

  test('a neck wider than its window is scrolled so the lit notes are in it', () => {
    const { cursor } = show(guitar);
    const view = neck();
    Object.defineProperties(view, { scrollWidth: { value: 900 }, clientWidth: { value: 300 } });
    Object.defineProperty(view.querySelector('.fretboard-string')!, 'offsetWidth', { value: 40 });
    const place = view.querySelector<HTMLElement>('[data-place="1:12"]')!;
    Object.defineProperties(place, { offsetLeft: { value: 700 }, offsetWidth: { value: 30 } });

    cursor.report([note(1, 12)]);
    // Past the names of the strings, with a fret of room before it.
    expect(view.scrollLeft).toBe(630);

    // A note already in the window leaves it where it is.
    const near = view.querySelector<HTMLElement>('[data-place="1:11"]')!;
    Object.defineProperties(near, { offsetLeft: { value: 720 }, offsetWidth: { value: 30 } });
    cursor.report([note(1, 11)]);
    expect(view.scrollLeft).toBe(630);
  });

  test('lit notes too far apart for the fret of room give it up, so the highest of them is in the window', () => {
    const { cursor } = show(guitar);
    const view = neck();
    Object.defineProperties(view, { scrollWidth: { value: 900 }, clientWidth: { value: 300 } });
    Object.defineProperty(view.querySelector('.fretboard-string')!, 'offsetWidth', { value: 40 });
    const placeAt = (place: string, offsetLeft: number) =>
      Object.defineProperties(view.querySelector<HTMLElement>(`[data-place="${place}"]`)!, {
        offsetLeft: { value: offsetLeft },
        offsetWidth: { value: 30 },
      });
    placeAt('6:5', 300);
    placeAt('1:10', 520);
    placeAt('1:12', 600);

    // With a fret of room the window would start at 230 and end at 530, short of the higher note's end at 550.
    cursor.report([note(1, 10), note(6, 5)]);
    expect(view.scrollLeft).toBe(250);

    // Notes that cannot both be in the window: the lowest is kept, right after the names of the strings.
    cursor.report([note(1, 12), note(6, 5)]);
    expect(view.scrollLeft).toBe(260);
  });

  test('a chord named in the field is drawn on the neck, with its root square and the string it leaves out', () => {
    show(guitar);
    expect(dots()).toEqual([]);

    showShape('Am');
    expect(dots()).toEqual(['6:0 X', '5:0 A root', '4:2 E', '3:2 A root', '2:1 C', '1:0 E']);
    const said = screen.getByRole('status');
    expect(said.textContent).toContain('A minor chord.');
    expect(within(said).getByText(/string 6 not played; string 5 open; string 4 fret 2/)).toBeDefined();
  });

  test('a scale named in the field is drawn within the position asked for, or from the open strings to fret 12', () => {
    show(guitar);

    showShape('A minor pentatonic at fret 5');
    expect(dots()).toEqual([
      '6:5 A root',
      '6:8 C',
      '5:5 D',
      '5:7 E',
      '4:5 G',
      '4:7 A root',
      '3:5 C',
      '3:7 D',
      '2:5 E',
      '2:8 G',
      '1:5 A root',
      '1:8 C',
    ]);
    expect(screen.getByRole('status').textContent).toContain('A minor pentatonic scale, frets 5 to 8.');

    showShape('A minor pentatonic');
    expect(dots().length).toBe(35);
    expect(dots()).toContain('6:12 E');
  });

  test('the neck grows to hold a shape that is higher than the track plays', () => {
    show(guitar);

    showShape('E blues at fret 12');
    expect(fretNumbers().at(-1)).toBe('15');
    expect(dots()).toContain('1:15 G');
  });

  test('the notes under the cursor are lit over a shape, lettered as the shape spells them', () => {
    const { cursor } = show(guitar);
    cursor.report([note(3, 3)]);
    expect(lit()).toEqual(['3:3 A#']);

    showShape('Bb major scale');
    expect(lit()).toEqual(['3:3 Bb']);
    expect(cursorWords()).toBe('At the cursor: string 3 fret 3 Bb');
  });

  test('a lit note is lettered as its note is written, not in the capitals of the page', () => {
    const { cursor } = show(guitar);
    applyLayout(tokens + lookStyles + fretboardStyles, 1440, 900);
    showShape('Bb major scale');
    cursor.report([note(3, 3)]);

    const place = neck().querySelector<HTMLElement>('.fretboard-lit.on')!;
    expect(place.dataset.name).toBe('Bb');
    // The page is lettered in capitals, which would make the flat a second B.
    expect(getComputedStyle(document.body).textTransform).toBe('uppercase');
    expect(getComputedStyle(place).textTransform).toBe('none');
    expect(getComputedStyle(place).letterSpacing).toBe('normal');
  });

  // The fretboard is as wide as the tab's window, which beside the library is narrower than a phone's screen.
  test.each([
    ['a tablet beside the library', 700, 800, 288],
    ['a small laptop beside the library', 800, 800, 388],
    ['a phone', 390, 844, 354],
  ])('on %s the shape field has a row with its name, and its two keys share the row under it', (_, width, height, fretboardWidth) => {
    show(guitar);
    applyLayout(tokens + lookStyles + fretboardStyles, width, height, fretboardWidth);
    const shape = document.querySelector<HTMLElement>('.fretboard-shape')!;
    const styleOf = (element: Element) => getComputedStyle(element);

    expect(styleOf(shape).flexWrap).toBe('wrap');
    expect(styleOf(shape).flexBasis).toBe('100%');
    expect(styleOf(screen.getByRole('textbox', { name: 'Shape' })).flexBasis).toBe('60%');
    expect(styleOf(screen.getByRole('button', { name: 'Show the shape' })).flexGrow).toBe('1');
    expect(styleOf(screen.getByRole('button', { name: 'Clear the shape' })).flexGrow).toBe('1');
  });

  test('where the fretboard is wide enough, the shape field and its keys are one row', () => {
    show(guitar);
    applyLayout(tokens + lookStyles + fretboardStyles, 1024, 768, 612);

    expect(getComputedStyle(document.querySelector('.fretboard-shape')!).flexWrap).toBe('nowrap');
  });

  test('a name that is not known is answered with a message, and nothing is drawn', () => {
    show(guitar);

    showShape('A bebop');
    expect(screen.getByRole('alert').textContent).toBe(
      'Unknown scale "bebop". Riffbook knows: major, natural minor, major pentatonic, minor pentatonic, blues.',
    );
    expect(dots()).toEqual([]);

    showShape('F');
    expect(screen.getByRole('alert').textContent).toBe('No open shape for F yet. Riffbook knows: C, D, Dm, E, Em, G, A, Am.');

    showShape('C7');
    expect(screen.getByRole('alert').textContent).toContain('"C7" is not a name Riffbook can read.');
  });

  test('Clear takes the shape and the message away', () => {
    show(guitar);
    const clear = screen.getByRole('button', { name: 'Clear the shape' }) as HTMLButtonElement;
    expect(clear.disabled).toBe(true);

    showShape('Em');
    expect(dots().length).toBe(6);
    fireEvent.click(clear);
    expect(dots()).toEqual([]);
    expect(screen.queryByRole('status')).toBeNull();
    expect((screen.getByRole('textbox', { name: 'Shape' }) as HTMLInputElement).value).toBe('');
    // The key goes dim, so the keyboard is put back in the field.
    expect(clear.disabled).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Shape' }));

    showShape('nonsense');
    expect(screen.getByRole('alert')).toBeDefined();
    fireEvent.click(clear);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('a shape is worked out again for another track: a scale fits a bass, a guitar chord does not', () => {
    const { rerender, cursor } = show(guitar);
    showShape('A minor pentatonic at fret 5');
    rerender(<Fretboard track={bass} cursor={cursor} />);
    expect(dots()).toEqual(['4:5 A root', '4:8 C', '3:5 D', '3:7 E', '2:5 G', '2:7 A root', '1:5 C', '1:7 D']);

    showShape('Am');
    expect(screen.getByRole('alert').textContent).toBe(
      'Chord shapes are worked out only for a six-string guitar in standard tuning without a capo. Scales work on this track.',
    );
    rerender(<Fretboard track={guitar} cursor={cursor} />);
    expect(dots().length).toBe(6);
  });

  test('with a capo the frets are counted from it, and the notes are those that sound', () => {
    const { cursor } = show(tracksOf('\\capo 2 0.6.4 2.5 2.4 0.3')[0]);

    expect(screen.getByText('Capo on fret 2. Frets are counted from it.')).toBeDefined();
    cursor.report([note(6, 0)]);
    expect(lit()).toEqual(['6:0 F#']);

    showShape('Am');
    expect(screen.getByRole('alert').textContent).toContain('without a capo');
  });

  test('a track with no tab says so in place of a neck', () => {
    show(keys);

    expect(screen.getByText('This track has no tab, so there is no fretboard to show.')).toBeDefined();
    expect(document.querySelector('.fretboard-neck')).toBeNull();
  });

  test('the notes under the cursor are put in words from the lowest string up', () => {
    const standard = guitar.strings.map((string) => string.midi);

    expect(cursorInWords([], standard, false)).toBe('no notes');
    expect(cursorInWords([note(3, 3), note(6, 1)], standard, false)).toBe('string 6 fret 1 F, string 3 fret 3 A#');
    expect(cursorInWords([note(3, 3)], standard, true)).toBe('string 3 fret 3 Bb');
  });
});

describe('the fretboard on the playing screen', () => {
  const file: TabFile = { bytes: text(porchSteps), format: 'alphatex' };

  async function openTab(tabId?: string) {
    const opened = render(<TabView title="Porch Steps" file={file} tabId={tabId} />);
    await waitFor(() => expect(document.querySelector('.sheet-mark')).not.toBeNull());
    return opened;
  }

  const key = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
  const pressed = (name: string) => key(name).getAttribute('aria-pressed') === 'true';
  const fretboard = () => screen.queryByRole('region', { name: 'Fretboard' });
  /** What the screen gave the sheet to report to, and how it last asked for the tab to be played. */
  const player = () => createSheet.mock.calls.at(-1)![4] as SheetEvents;
  const asked = () => sheet.setPractice.mock.lastCall![0];

  beforeEach(() => {
    createSheet.mockImplementation((...args: unknown[]) => {
      queueMicrotask((args[4] as SheetEvents).onDrawn);
      return sheet;
    });
    Element.prototype.scrollTo = vi.fn();
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  test('a tab opens without the fretboard, and the Fretboard key shows it under the sheet', async () => {
    await openTab('tab-a');
    expect(fretboard()).toBeNull();
    expect(pressed('Fretboard')).toBe(false);

    fireEvent.click(key('Fretboard'));
    expect(pressed('Fretboard')).toBe(true);
    const displays = document.querySelector('.player-displays')!;
    expect([...displays.children].map((display) => display.getAttribute('aria-label'))).toEqual(['Notes', 'Sheet', 'Fretboard']);
    expect(asked().fretboard).toBe(true);

    fireEvent.click(key('Fretboard'));
    expect(fretboard()).toBeNull();
    expect(asked().fretboard).toBe(false);
    // The sheet was drawn once and kept through it.
    expect(createSheet).toHaveBeenCalledTimes(1);
  });

  test('in a window too low for every display, switching the fretboard on scrolls the displays down to it', async () => {
    await openTab('tab-a');
    const displays = document.querySelector<HTMLElement>('.player-displays')!;
    // The notes and the sheet fill the window, and the fretboard comes under them.
    Object.defineProperty(displays, 'scrollHeight', { get: () => (fretboard() ? 442 : 262) });
    expect(displays.scrollTop).toBe(0);

    fireEvent.click(key('Fretboard'));
    expect(displays.scrollTop).toBe(442);

    // Switched off, the displays are left alone.
    displays.scrollTop = 0;
    fireEvent.click(key('Fretboard'));
    expect(displays.scrollTop).toBe(0);
  });

  test('whether the fretboard is shown is kept for the tab, as the other practice settings are', async () => {
    const first = await openTab('tab-a');
    fireEvent.click(key('Fretboard'));
    first.unmount();

    const second = await openTab('tab-a');
    await waitFor(() => expect(fretboard()).not.toBeNull());
    expect(pressed('Fretboard')).toBe(true);
    second.unmount();

    // Another tab starts as any tab does.
    await openTab('tab-b');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(fretboard()).toBeNull();
  });

  test('the notes under the cursor are lit on the playing screen as the player reports them', async () => {
    await openTab();
    fireEvent.click(key('Fretboard'));

    // Not wrapped in act: the report is acted on inside the call.
    player().onCursor([note(5, 2), note(6, 0)]);
    expect(lit()).toEqual(['5:2 B', '6:0 E']);
    player().onCursor([note(4, 2)]);
    expect(lit()).toEqual(['4:2 E']);
  });

  test('the fretboard follows the track picker', async () => {
    await openTab();
    fireEvent.click(key('Fretboard'));
    expect(stringNames()).toEqual(['1 E', '2 B', '3 G', '4 D', '5 A', '6 E']);

    fireEvent.change(screen.getByRole('combobox', { name: 'Track' }), { target: { value: '1' } });
    expect(stringNames()).toEqual(['1 G', '2 D', '3 A', '4 E']);
    player().onCursor([note(4, 3)]);
    expect(lit()).toEqual(['4:3 G']);

    fireEvent.change(screen.getByRole('combobox', { name: 'Track' }), { target: { value: '2' } });
    expect(screen.getByText('This track has no tab, so there is no fretboard to show.')).toBeDefined();
  });

  test('a fretboard switched on after the cursor moved lights the notes the cursor is on', async () => {
    await openTab();
    player().onCursor([note(6, 3)]);
    expect(fretboard()).toBeNull();

    fireEvent.click(key('Fretboard'));
    expect(lit()).toEqual(['6:3 G']);
  });

  test('the last display lit stays lit, whichever of the three it is', async () => {
    await openTab();
    fireEvent.click(key('Fretboard'));
    fireEvent.click(key('Notes'));
    fireEvent.click(key('Sheet'));
    expect([pressed('Notes'), pressed('Sheet'), pressed('Fretboard')]).toEqual([false, false, true]);
    expect(document.querySelector<HTMLElement>('section.sheet')!.hidden).toBe(true);

    // The fretboard is the only one lit now, so pressing it changes nothing.
    fireEvent.click(key('Fretboard'));
    expect(pressed('Fretboard')).toBe(true);
    expect(fretboard()).not.toBeNull();

    fireEvent.click(key('Sheet'));
    fireEvent.click(key('Fretboard'));
    expect([pressed('Notes'), pressed('Sheet'), pressed('Fretboard')]).toEqual([false, true, false]);
    // And so with the sheet.
    fireEvent.click(key('Sheet'));
    expect(pressed('Sheet')).toBe(true);
  });
});
