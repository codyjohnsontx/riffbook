import * as alphaTab from '@coderline/alphatab';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { TabFile } from '../app/api.ts';
import appStyles from '../app/App.css?raw';
import lookStyles from '../look/look.css?raw';
import tokens from '../look/tokens.css?raw';
import { applyLayout } from '../test-layout.ts';
import type { Sheet, SheetEvents } from './engine.ts';
import porchSteps from './fixtures/porch-steps.alphatex?raw';
import playerStyles from './player.css?raw';
import practiceStyles from './practice.css?raw';
import { DEFAULT_PRACTICE } from './practice.ts';
import type { Practice } from './practice.ts';
import { loadPractice, savePractice } from './practiceStore.ts';
import { TabView } from './TabView.tsx';

alphaTab.Logger.logLevel = alphaTab.LogLevel.None;

// alphaTab cannot draw or play in the test environment, so the sheet is a
// stand-in that records what it was asked for. Reading the file is alphaTab's own.
const sheet = {
  showTrack: vi.fn<Sheet['showTrack']>(),
  // Every bar is 100 wide and 80 high, four to a line.
  barRect: vi.fn<Sheet['barRect']>((bar) => ({ x: (bar % 4) * 100, y: Math.floor(bar / 4) * 80, width: 100, height: 80 })),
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

// Porch Steps: three tracks (Guitar, Bass, Keys), eight bars, 96 beats a minute.
const file: TabFile = { bytes: new TextEncoder().encode(porchSteps), format: 'alphatex' };

/** Opens a tab on the playing screen, with the sheet drawn. Each `tabId` has its own practice settings. */
async function openTab(tabId?: string) {
  const opened = render(<TabView title="Porch Steps" file={file} tabId={tabId} />);
  await waitFor(() => expect(document.querySelector('.sheet-mark')).not.toBeNull());
  return opened;
}

const key = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const lit = (name: string) => key(name).getAttribute('aria-pressed') === 'true';
const speed = () => (screen.getByRole('slider', { name: 'Speed %' }) as HTMLInputElement).value;
const tempo = () => screen.getByText(/BPM/).closest('p')!.textContent;
const loop = () => screen.getByRole('group', { name: 'Loop' }).querySelector('[aria-live] .unseen')!.textContent;
const barCount = () => document.querySelector('.bar-count')!.textContent;
/** The bar at a place of the stand-in sheet, counted from 1: four to a line. */
function clickBar(bar: number, shiftKey = false) {
  const page = document.querySelector('.sheet-page')!;
  fireEvent.click(page, { clientX: ((bar - 1) % 4) * 100 + 50, clientY: Math.floor((bar - 1) / 4) * 80 + 40, shiftKey });
}

/** What the screen gave the sheet to report to, and how it last asked for the tab to be played. */
const player = () => createSheet.mock.calls.at(-1)![4] as SheetEvents;
const asked = () => sheet.setPractice.mock.lastCall![0];

beforeEach(() => {
  createSheet.mockImplementation((...args: unknown[]) => {
    queueMicrotask((args[4] as SheetEvents).onDrawn);
    return sheet;
  });
  Element.prototype.scrollTo = vi.fn();
  // The test environment has no IndexedDB of its own. Each test gets an empty one.
  vi.stubGlobal('indexedDB', new IDBFactory());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test('a tab starts at full speed, with no loop, no clicks and every track heard', async () => {
  await openTab('tab-a');

  expect(speed()).toBe('100');
  expect(tempo()).toBe('96 BPMpitch kept');
  expect(loop()).toBe('No loop');
  expect(key('Clear').disabled).toBe(true);
  for (const name of ['Set loop', 'Metronome', 'Count-in', 'Mute Guitar', 'Solo Guitar', 'Mute Bass', 'Solo Bass', 'Mute Keys', 'Solo Keys']) {
    expect(lit(name)).toBe(false);
  }
  expect(lit('Auto-scroll')).toBe(true);
  expect(asked()).toEqual(DEFAULT_PRACTICE);
});

test('the speed keys and the knob set the speed, and the tempo heard is shown', async () => {
  await openTab();

  fireEvent.click(key('-10%'));
  fireEvent.click(key('-10%'));
  expect(speed()).toBe('80');
  expect(tempo()).toBe('77 BPMpitch kept');
  expect(asked().speed).toBe(80);

  fireEvent.change(screen.getByRole('slider', { name: 'Speed %' }), { target: { value: '135' } });
  expect(tempo()).toBe('130 BPMpitch kept');
  fireEvent.click(key('+10%'));
  fireEvent.click(key('+10%'));
  // The fastest the player goes.
  expect(speed()).toBe('150');
  expect(key('+10%').disabled).toBe(true);
  expect(asked().speed).toBe(150);

  fireEvent.click(key('100%'));
  expect(speed()).toBe('100');
  expect(key('100%').disabled).toBe(true);

  fireEvent.change(screen.getByRole('slider', { name: 'Speed %' }), { target: { value: '30' } });
  fireEvent.click(key('-10%'));
  expect(speed()).toBe('25');
  expect(key('-10%').disabled).toBe(true);
  expect(tempo()).toBe('24 BPMpitch kept');
});

test('two presses of a speed key before the screen is drawn again both count', async () => {
  await openTab();

  act(() => {
    key('-10%').click();
    key('-10%').click();
  });
  expect(speed()).toBe('80');
});

test('a change of tempo in the tab changes the tempo shown, at the speed chosen', async () => {
  await openTab();
  fireEvent.click(key('-10%'));
  expect(tempo()).toBe('86 BPMpitch kept');

  // The player reaches a faster part of the tab.
  act(() => player().onTempo(132));
  expect(tempo()).toBe('119 BPMpitch kept');
  fireEvent.click(key('100%'));
  expect(tempo()).toBe('132 BPMpitch kept');

  act(() => player().onTempo(96));
  expect(tempo()).toBe('96 BPMpitch kept');
});

test('Set loop, then two bars of the sheet, loops them, and Clear ends the loop', async () => {
  await openTab();

  fireEvent.click(key('Set loop'));
  expect(lit('Set loop')).toBe(true);
  expect(screen.getByText('Loop: choose the first bar')).toBeDefined();
  clickBar(3);
  expect(screen.getByText('Loop from bar 3: choose the last bar')).toBeDefined();
  // Choosing the ends does not move the player.
  expect(sheet.seekBar).not.toHaveBeenCalled();
  expect(barCount()).toBe('Bar 1 of 8');
  expect(asked().loop).toBeNull();

  clickBar(6);
  expect(loop()).toBe('Loop: bars 3 to 6');
  expect(asked().loop).toEqual({ from: 2, to: 5 });
  expect(lit('Set loop')).toBe(false);
  expect(screen.queryByText(/choose the/)).toBeNull();
  // The screen shows the first bar of the loop. The player goes there by itself.
  expect(barCount()).toBe('Bar 3 of 8');

  fireEvent.click(key('Clear'));
  expect(loop()).toBe('No loop');
  expect(asked().loop).toBeNull();
  expect(key('Clear').disabled).toBe(true);
  expect(barCount()).toBe('Bar 3 of 8');
});

test('a loop set backwards is the same loop', async () => {
  await openTab();

  fireEvent.click(key('Set loop'));
  clickBar(6);
  clickBar(2);
  expect(loop()).toBe('Loop: bars 2 to 6');
  expect(asked().loop).toEqual({ from: 1, to: 5 });
  expect(barCount()).toBe('Bar 2 of 8');
});

test('the same bar chosen twice loops that one bar', async () => {
  await openTab();

  fireEvent.click(key('Set loop'));
  clickBar(4);
  clickBar(4);
  expect(loop()).toBe('Loop: bar 4');
  expect(asked().loop).toEqual({ from: 3, to: 3 });
});

test('the ends of a loop can be chosen with the bar keys, without a click on the sheet', async () => {
  await openTab();

  fireEvent.click(key('Set loop'));
  fireEvent.click(key('Next bar'));
  fireEvent.click(key('Use bar 2'));
  expect(screen.getByText('Loop from bar 2: choose the last bar')).toBeDefined();
  fireEvent.click(key('Next bar'));
  fireEvent.click(key('Next bar'));
  fireEvent.click(key('Use bar 4'));

  expect(loop()).toBe('Loop: bars 2 to 4');
  expect(asked().loop).toEqual({ from: 1, to: 3 });
});

test('with a loop set, the bar keys reach every bar while the ends of a new one are chosen', async () => {
  await openTab();
  fireEvent.click(key('Set loop'));
  clickBar(3);
  clickBar(4);
  expect(key('Prev bar').disabled).toBe(true);

  // From here on only keys are pressed.
  fireEvent.click(key('Set loop'));
  // The player is let out of the old loop too, or it would not go to a bar outside it.
  expect(asked().loop).toBeNull();
  fireEvent.click(key('Prev bar'));
  fireEvent.click(key('Prev bar'));
  expect(barCount()).toBe('Bar 1 of 8');
  expect(sheet.seekBar).toHaveBeenLastCalledWith(0);
  expect(key('Prev bar').disabled).toBe(true);
  for (let presses = 0; presses < 5; presses += 1) {
    fireEvent.click(key('Next bar'));
  }
  fireEvent.click(key('Use bar 6'));
  fireEvent.click(key('Next bar'));
  fireEvent.click(key('Next bar'));
  expect(key('Next bar').disabled).toBe(true);
  fireEvent.click(key('Use bar 8'));

  expect(loop()).toBe('Loop: bars 6 to 8');
  expect(asked().loop).toEqual({ from: 5, to: 7 });
  expect(barCount()).toBe('Bar 6 of 8');
});

test('giving up a new loop goes back to the first bar of the one there was', async () => {
  await openTab();
  fireEvent.click(key('Set loop'));
  clickBar(2);
  clickBar(3);

  fireEvent.click(key('Set loop'));
  for (let presses = 0; presses < 4; presses += 1) {
    fireEvent.click(key('Next bar'));
  }
  expect(barCount()).toBe('Bar 6 of 8');
  fireEvent.click(key('Set loop'));
  expect(asked().loop).toEqual({ from: 1, to: 2 });
  expect(barCount()).toBe('Bar 2 of 8');
});

test('Set loop pressed again, or Clear, gives up choosing and keeps the loop there was', async () => {
  await openTab();
  fireEvent.click(key('Set loop'));
  clickBar(2);
  clickBar(3);

  fireEvent.click(key('Set loop'));
  clickBar(7);
  fireEvent.click(key('Set loop'));
  expect(lit('Set loop')).toBe(false);
  expect(screen.queryByText(/choose the/)).toBeNull();
  expect(loop()).toBe('Loop: bars 2 to 3');

  // With nothing chosen yet, Clear gives up choosing and ends the loop as well.
  fireEvent.click(key('Set loop'));
  fireEvent.click(key('Clear'));
  expect(lit('Set loop')).toBe(false);
  expect(loop()).toBe('No loop');
});

test('a click with Shift held loops from the chosen bar to the clicked one, in either direction', async () => {
  await openTab();

  clickBar(5);
  expect(barCount()).toBe('Bar 5 of 8');
  clickBar(7, true);
  expect(loop()).toBe('Loop: bars 5 to 7');
  expect(barCount()).toBe('Bar 5 of 8');

  clickBar(6);
  clickBar(5, true);
  expect(loop()).toBe('Loop: bars 5 to 6');
  expect(asked().loop).toEqual({ from: 4, to: 5 });
});

test('a click with Shift held that gives the loop there already is sends the player to its first bar', async () => {
  await openTab();
  clickBar(2);
  clickBar(4, true);
  // The player goes to the start of a new loop by itself.
  expect(sheet.restart).not.toHaveBeenCalled();
  fireEvent.click(key('Next bar'));
  fireEvent.click(key('Next bar'));
  expect(barCount()).toBe('Bar 4 of 8');

  clickBar(2, true);
  expect(loop()).toBe('Loop: bars 2 to 4');
  expect(barCount()).toBe('Bar 2 of 8');
  expect(sheet.restart).toHaveBeenCalledTimes(1);
});

test('with a loop the bar keys, Restart and a click stay inside it', async () => {
  await openTab();
  fireEvent.click(key('Set loop'));
  clickBar(3);
  clickBar(5);
  expect(barCount()).toBe('Bar 3 of 8');
  expect(key('Prev bar').disabled).toBe(true);

  fireEvent.click(key('Next bar'));
  fireEvent.click(key('Next bar'));
  expect(barCount()).toBe('Bar 5 of 8');
  expect(key('Next bar').disabled).toBe(true);
  expect(sheet.seekBar).toHaveBeenLastCalledWith(4);

  // A bar after the loop gives its last bar, and one before it its first.
  clickBar(8);
  expect(barCount()).toBe('Bar 5 of 8');
  clickBar(1);
  expect(barCount()).toBe('Bar 3 of 8');
  expect(sheet.seekBar).toHaveBeenLastCalledWith(2);

  fireEvent.click(key('Next bar'));
  fireEvent.click(key('Restart'));
  expect(barCount()).toBe('Bar 3 of 8');
  expect(sheet.restart).toHaveBeenCalledTimes(1);

  fireEvent.click(key('Clear'));
  expect(key('Prev bar').disabled).toBe(false);
  clickBar(8);
  expect(barCount()).toBe('Bar 8 of 8');
});

test('a loop set while playing is followed as the player reports it', async () => {
  await openTab();
  act(() => {
    player().onSound({ status: 'ready' });
    player().onPlaying(true);
    player().onPosition(6, 100, false);
  });
  expect(barCount()).toBe('Bar 7 of 8');

  fireEvent.click(key('Set loop'));
  clickBar(2);
  clickBar(3);
  expect(barCount()).toBe('Bar 2 of 8');
  // The player is not paused or sent anywhere by the screen: the loop itself moves it.
  expect(sheet.pause).not.toHaveBeenCalled();
  expect(sheet.seekBar).not.toHaveBeenCalled();

  act(() => player().onPosition(2, 0, false));
  expect(barCount()).toBe('Bar 3 of 8');
  act(() => player().onPosition(1, 0, true));
  expect(barCount()).toBe('Bar 2 of 8');
});

test('the bars of a loop are drawn in the sheet, one band for each line it is on', async () => {
  await openTab();
  const bands = () =>
    [...document.querySelectorAll<HTMLElement>('.sheet-loop')].map((band) => [band.className, band.style.left, band.style.top, band.style.width]);
  expect(bands()).toEqual([]);

  fireEvent.click(key('Set loop'));
  clickBar(3);
  // The first end shows while the second is chosen.
  expect(bands()).toEqual([['sheet-loop starts ends', '200px', '0px', '100px']]);

  clickBar(6);
  // The stand-in sheet has four bars to a line: bars 3 and 4 on the first, 5 and 6 on the second.
  expect(bands()).toEqual([
    ['sheet-loop starts', '200px', '0px', '200px'],
    ['sheet-loop ends', '0px', '80px', '200px'],
  ]);

  fireEvent.click(key('Clear'));
  expect(bands()).toEqual([]);
});

test('Metronome and Count-in each switch their own click', async () => {
  await openTab();

  fireEvent.click(key('Metronome'));
  expect(lit('Metronome')).toBe(true);
  expect(asked()).toEqual({ ...DEFAULT_PRACTICE, metronome: true });

  fireEvent.click(key('Count-in'));
  expect(lit('Count-in')).toBe(true);
  expect(asked()).toEqual({ ...DEFAULT_PRACTICE, metronome: true, countIn: true });

  fireEvent.click(key('Metronome'));
  expect(lit('Metronome')).toBe(false);
  expect(asked()).toEqual({ ...DEFAULT_PRACTICE, countIn: true });
});

test('the beats of the count-in show in large digits over the tab, and go when playing starts', async () => {
  await openTab();
  expect(screen.queryByRole('timer')).toBeNull();

  act(() => player().onCountIn(1));
  expect(screen.getByRole('timer', { name: 'Count-in' }).textContent).toBe('1');
  expect(screen.getByRole('timer').closest('.player-window')).not.toBeNull();
  act(() => player().onCountIn(2));
  act(() => player().onCountIn(3));
  expect(screen.getByRole('timer').textContent).toBe('3');

  act(() => player().onCountIn(null));
  expect(screen.queryByRole('timer')).toBeNull();
});

test('each track has its own Mute and Solo, and a track can be both', async () => {
  await openTab();
  const tracks = within(screen.getByRole('list', { name: 'Tracks' })).getAllByRole('listitem');
  expect(tracks.map((track) => track.querySelector('.practice-track')!.textContent)).toEqual(['Guitar', 'Bass', 'Keys']);

  fireEvent.click(key('Mute Bass'));
  fireEvent.click(key('Solo Guitar'));
  fireEvent.click(key('Solo Keys'));
  expect(asked()).toEqual({ ...DEFAULT_PRACTICE, muted: [1], soloed: [0, 2] });
  expect(['Mute Bass', 'Solo Guitar', 'Solo Keys'].map(lit)).toEqual([true, true, true]);
  expect(['Mute Guitar', 'Solo Bass', 'Mute Keys'].map(lit)).toEqual([false, false, false]);

  fireEvent.click(key('Mute Keys'));
  expect(asked()).toEqual({ ...DEFAULT_PRACTICE, muted: [1, 2], soloed: [0, 2] });
  expect([lit('Mute Keys'), lit('Solo Keys')]).toEqual([true, true]);

  fireEvent.click(key('Solo Guitar'));
  fireEvent.click(key('Mute Bass'));
  expect(asked()).toEqual({ ...DEFAULT_PRACTICE, muted: [2], soloed: [2] });
});

/** A screen of a given size in pixels. It answers questions about the least and greatest width and height, and says when it is turned to another size. */
function screenOf(width: number, height: number) {
  const listeners = new Set<() => void>();
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query.split(',').some((part) => {
        const limits = Array.from(part.matchAll(/\((min|max)-(width|height): (\d+)px\)/g));
        return (
          limits.length > 0 &&
          limits.every(([, limit, side, px]) => {
            const size = side === 'width' ? width : height;
            return limit === 'min' ? size >= Number(px) : size <= Number(px);
          })
        );
      });
    },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }));
  return (nextWidth: number, nextHeight: number) =>
    act(() => {
      width = nextWidth;
      height = nextHeight;
      listeners.forEach((each) => each());
    });
}

/**
 * Opens a tab on a screen of this size, laid out as the style sheets say for it. What the styles put away
 * is then not found by its role, as a person does not find it. Gives the way to turn the screen to another size.
 */
async function openTabOn(width: number, height: number) {
  const styles = tokens + lookStyles + appStyles + playerStyles + practiceStyles;
  const turnScreen = screenOf(width, height);
  await openTab();
  applyLayout(styles, width, height);
  return (nextWidth: number, nextHeight: number) => {
    // The sheet of the size before is the last one put in the page.
    document.head.querySelector('style:last-of-type')!.remove();
    applyLayout(styles, nextWidth, nextHeight);
    turnScreen(nextWidth, nextHeight);
  };
}

/** The tools as a person finds them: nothing while they are put away. */
const tools = () => screen.queryByRole('slider', { name: 'Speed %' })?.closest<HTMLElement>('.practice') ?? null;
const practiceKey = () => screen.queryByRole('button', { name: 'Practice' });

// Beside the library the tools are shown at once only where the window is wide and high enough for them and the tab.
test.each([
  [1101, 801],
  [1440, 900],
  [1920, 1080],
])('on a %i by %i screen the tools are shown, with no Practice key', async (width, height) => {
  await openTabOn(width, height);

  expect(tools()).not.toBeNull();
  expect(practiceKey()).toBeNull();
});

test.each([
  [640, 900],
  // A phone held sideways gets the phone layout, so it has the Practice key too.
  [844, 390],
  [932, 499],
  // Beside the library, in a window that is narrow or low: the tools would take the room of the tab.
  [641, 800],
  [700, 900],
  [768, 1024],
  [820, 1180],
  [1100, 1400],
  [1024, 500],
  [1024, 768],
  [1280, 720],
  [1366, 768],
  [1920, 800],
])('on a %i by %i screen the Practice key shows and hides the tools, which play the tab the same way', async (width, height) => {
  await openTabOn(width, height);
  expect(lit('Practice')).toBe(false);
  expect(tools()).toBeNull();

  fireEvent.click(key('Practice'));
  expect(lit('Practice')).toBe(true);
  fireEvent.click(key('-10%'));
  fireEvent.click(key('Mute Bass'));
  fireEvent.click(key('Auto-scroll'));

  fireEvent.click(key('Practice'));
  expect(tools()).toBeNull();
  expect(asked()).toEqual({ ...DEFAULT_PRACTICE, speed: 90, muted: [1] });

  fireEvent.click(key('Practice'));
  expect(speed()).toBe('90');
  expect(lit('Mute Bass')).toBe(true);
  expect(lit('Auto-scroll')).toBe(false);
});

test('a window made large enough shows the tools, and made small again puts them away', async () => {
  const sizeTo = await openTabOn(1024, 768);
  expect(tools()).toBeNull();

  sizeTo(1440, 900);
  expect(tools()).not.toBeNull();
  expect(practiceKey()).toBeNull();
  sizeTo(1024, 768);
  expect(tools()).toBeNull();
  expect(lit('Practice')).toBe(false);
});

test('tools opened in a small window stay open when it is made larger and small again', async () => {
  const sizeTo = await openTabOn(1280, 720);
  fireEvent.click(key('Practice'));

  sizeTo(1440, 900);
  expect(tools()).not.toBeNull();
  sizeTo(1280, 720);
  expect(tools()).not.toBeNull();
  expect(lit('Practice')).toBe(true);
});

test('a small tablet has one Practice key whichever way it is held, with the tools put away behind it', async () => {
  const turnTo = await openTabOn(600, 960);
  expect(tools()).toBeNull();
  expect(lit('Practice')).toBe(false);

  // On its side it is wider than a phone, and too low for the tools and the tab.
  turnTo(960, 600);
  expect(tools()).toBeNull();
  expect(lit('Practice')).toBe(false);
  fireEvent.click(key('Practice'));
  expect(tools()).not.toBeNull();

  turnTo(600, 960);
  expect(tools()).toBeNull();
  expect(lit('Practice')).toBe(false);
});

test('the Practice key beside the library keeps the focus when it is pressed', async () => {
  await openTabOn(768, 1024);

  key('Practice').focus();
  fireEvent.click(key('Practice'));
  expect(document.activeElement).toBe(key('Practice'));
  fireEvent.click(key('Practice'));
  expect(document.activeElement).toBe(key('Practice'));
});

test('the Practice key is one of the tools, and a screen reader is told what the group is', async () => {
  await openTabOn(1024, 768);

  const group = screen.getByRole('group', { name: 'Practice tools' });
  expect(group.contains(key('Practice'))).toBe(true);
  fireEvent.click(key('Practice'));
  expect(group.contains(tools())).toBe(true);
  // The group has no box, so the key and the tools are laid out among the other keys under the tab.
  expect(getComputedStyle(group).display).toBe('contents');
});

test('a phone turned on its side keeps the tools put away behind the Practice key', async () => {
  const turnTo = await openTabOn(390, 844);
  fireEvent.click(key('Practice'));
  expect(tools()).not.toBeNull();

  turnTo(844, 390);
  expect(tools()).not.toBeNull();
  expect(lit('Practice')).toBe(true);
  fireEvent.click(key('Practice'));
  expect(tools()).toBeNull();
});

/** A length of the style sheets in pixels, on a screen of this height. It knows px, dvh, min, max, taking away, and the look's own measures. */
function pixels(length: string, height: number) {
  const measures = getComputedStyle(document.documentElement);
  let rest = length;
  while (rest.includes('var(')) {
    rest = rest.replace(/var\((--[\w-]+)\)/g, (_, name: string) => measures.getPropertyValue(name));
  }
  rest = rest.replace(/([\d.]+)dvh/g, (_, share: string) => `${(Number(share) * height) / 100}px`);
  const difference = (sum: string) => sum.split(' - ').map(parseFloat).reduce((left, right) => left - right);
  const innermost = /(min|max)\(([^()]*)\)/;
  for (let found = innermost.exec(rest); found; found = innermost.exec(rest)) {
    const [whole, kind, inside] = found;
    rest = rest.replace(whole, `${Math[kind as 'min' | 'max'](...inside.split(',').map(difference))}px`);
  }
  return difference(rest);
}
const keyHeight = (name: string) => getComputedStyle(key(name)).height;
/** The room beside the lettering of a key. */
const keyPad = (name: string) => getComputedStyle(key(name).querySelector('.key-cap')!).paddingLeft;

/**
 * The greatest height of the tools on a screen of this height. The test environment works lengths out
 * for its own window only, so the tools are checked to take the look's measure, which is worked out here.
 * In a narrow window they give up `less` pixels of it, the height of the Practice key.
 */
function toolsAtMost(height: number, less = 0) {
  const measure = getComputedStyle(document.documentElement).getPropertyValue('--tools-tall');
  expect(parseFloat(getComputedStyle(tools()!).maxHeight)).toBeCloseTo(pixels(measure, innerHeight) - less);
  return pixels(measure, height) - less;
}

// Beside the library the tab's window gets the height the keys leave. Three rows of full-size keys under
// the transport leave a laptop's window too little for the strings and the sheet.
test.each([
  [1366, 650, 0],
  [1280, 720, 0],
  // Narrow as well as low: the Practice key has a row of its own, and the tools give up its height.
  [1024, 768, 40],
])('on a %i by %i screen the keys under the tab are smaller and the opened tools take under a quarter of the height', async (width, height, less) => {
  await openTabOn(width, height);
  fireEvent.click(key('Practice'));

  expect([keyHeight('Restart'), keyHeight('Sheet'), keyHeight('Practice'), keyHeight('Set loop'), keyHeight('Mute Bass')]).toEqual(
    Array(5).fill('40px'),
  );
  // Narrower too, so that Notes and Sheet share a row in the narrowest window.
  expect([keyPad('Notes'), keyPad('Sheet'), keyPad('Practice')]).toEqual(Array(3).fill('12px'));
  expect(toolsAtMost(height, less)).toBeLessThan(height / 4);
});

test.each([
  // High enough for the tools of a tab with two rows of tracks.
  [1440, 900, 250],
  [1920, 1080, 378],
])('on a %i by %i screen the keys keep their size, and the tools take at most %i pixels', async (width, height, most) => {
  await openTabOn(width, height);

  expect([keyHeight('Restart'), keyHeight('Sheet'), keyHeight('Set loop'), keyHeight('Mute Bass')]).toEqual(Array(4).fill('48px'));
  expect(keyPad('Notes')).toBe('14px');
  expect(toolsAtMost(height)).toBe(most);
});

// A tablet held upright: the keys wrap into many rows there, and the tools may not take the window's room.
test.each([
  [768, 1024, 216],
  [820, 1180, 365],
])('on a %i by %i screen the keys keep their size, and the opened tools take at most %i pixels', async (width, height, most) => {
  await openTabOn(width, height);
  fireEvent.click(key('Practice'));

  expect([keyHeight('Restart'), keyHeight('Sheet'), keyHeight('Practice'), keyHeight('Set loop'), keyHeight('Mute Bass')]).toEqual(
    Array(5).fill('48px'),
  );
  expect(keyPad('Notes')).toBe('14px');
  expect(toolsAtMost(height, 48)).toBe(most);
  // The tools are taller than their box, so the knob is at its top and not half way down.
  expect(getComputedStyle(tools()!).alignItems).toBe('flex-start');
});

// Narrower than a tablet the keys stand one or two to a row, and the tab's window has little left.
test.each([
  [641, 800, '40px', 86],
  [700, 900, '48px', 106],
  [767, 1024, '48px', 106],
])('on a %i by %i screen two rows of the opened tools show: keys of %s, at most %i pixels', async (width, height, tall, most) => {
  await openTabOn(width, height);
  fireEvent.click(key('Practice'));

  expect(keyHeight('Set loop')).toBe(tall);
  expect(parseFloat(getComputedStyle(tools()!).maxHeight)).toBe(most);
});

test.each([
  [390, 844],
  [844, 390],
])('on a %i by %i screen the keys keep their size, and the opened tools are as high as they need', async (width, height) => {
  await openTabOn(width, height);
  fireEvent.click(key('Practice'));

  expect([keyHeight('Restart'), keyHeight('Sheet'), keyHeight('Set loop'), keyHeight('Mute Bass')]).toEqual(Array(4).fill('48px'));
  expect(getComputedStyle(tools()!).maxHeight).toBe('none');
});

test('beside the library the sheet keeps a least height, and the notes display gives up some of its own', async () => {
  await openTabOn(1366, 650);
  const sheetOf = () => getComputedStyle(document.querySelector('.sheet')!);

  expect(sheetOf().minHeight).toBe('120px');
  expect(getComputedStyle(document.querySelector('.notes')!).flexShrink).toBe('1');

  // Switched off, the sheet takes no room at all.
  fireEvent.click(key('Sheet'));
  expect(sheetOf().minHeight).toBe('0px');
});

test('the unseen names in the track keys stay inside the tools, so they cannot make the page longer', async () => {
  await openTabOn(1280, 720);
  fireEvent.click(key('Practice'));

  // An unseen name is placed from the nearest box that is itself placed. Without one, it lies outside the
  // tools when they scroll, below the end of the page.
  expect(getComputedStyle(tools()!).position).toBe('relative');
  expect(getComputedStyle(screen.getByRole('list', { name: 'Tracks' })).position).toBe('relative');
});

const changed: Practice = { speed: 70, loop: { from: 2, to: 4 }, metronome: true, countIn: true, muted: [1], soloed: [0] };

/** Changes every setting by hand, to what `changed` says. */
function changeEverything() {
  for (let presses = 0; presses < 3; presses += 1) {
    fireEvent.click(key('-10%'));
  }
  fireEvent.click(key('Set loop'));
  clickBar(3);
  clickBar(5);
  fireEvent.click(key('Metronome'));
  fireEvent.click(key('Count-in'));
  fireEvent.click(key('Mute Bass'));
  fireEvent.click(key('Solo Guitar'));
}

test('the settings of a tab are kept on the device and are there when it is opened again', async () => {
  const first = await openTab('tab-a');
  changeEverything();
  expect(asked()).toEqual(changed);
  first.unmount();

  await openTab('tab-a');
  await waitFor(() => expect(speed()).toBe('70'));
  expect(tempo()).toBe('67 BPMpitch kept');
  expect(loop()).toBe('Loop: bars 3 to 5');
  expect(['Metronome', 'Count-in', 'Mute Bass', 'Solo Guitar'].map(lit)).toEqual([true, true, true, true]);
  expect(['Mute Guitar', 'Solo Bass', 'Mute Keys', 'Solo Keys'].map(lit)).toEqual([false, false, false, false]);
  // The player is told, and the screen is at the first bar of the loop.
  expect(asked()).toEqual(changed);
  expect(barCount()).toBe('Bar 3 of 8');
  expect(key('Prev bar').disabled).toBe(true);
});

test('switching to another tab and back gives each tab its own settings', async () => {
  const first = await openTab('tab-a');
  changeEverything();
  first.unmount();

  // Another tab starts as any tab does, whatever the first one was left at.
  const second = await openTab('tab-b');
  await act(async () => {
    await loadPractice('tab-b');
  });
  expect(speed()).toBe('100');
  expect(loop()).toBe('No loop');
  expect(asked()).toEqual(DEFAULT_PRACTICE);
  fireEvent.click(key('+10%'));
  fireEvent.click(key('Solo Keys'));
  second.unmount();

  const again = await openTab('tab-a');
  await waitFor(() => expect(asked()).toEqual(changed));
  again.unmount();

  await openTab('tab-b');
  await waitFor(() => expect(asked()).toEqual({ ...DEFAULT_PRACTICE, speed: 110, soloed: [2] }));
  expect(speed()).toBe('110');
  expect(lit('Solo Keys')).toBe(true);
});

test('kept settings that no longer fit the tab go back to how a tab starts, and the rest are used', async () => {
  // Kept when the tab had more bars and more tracks than the eight bars and three tracks it has now.
  await savePractice('tab-a', { ...changed, loop: { from: 6, to: 11 }, muted: [1, 5], soloed: [3] });
  await openTab('tab-a');

  await waitFor(() => expect(speed()).toBe('70'));
  expect(loop()).toBe('No loop');
  expect(barCount()).toBe('Bar 1 of 8');
  expect(asked()).toEqual({ ...changed, loop: null, muted: [1], soloed: [] });
  expect(lit('Mute Bass')).toBe(true);
});

test('something on the device that is not a setting at all is not used', async () => {
  await savePractice('tab-a', 'fast' as unknown as Practice);
  await openTab('tab-a');
  await act(async () => {
    await loadPractice('tab-a');
  });

  expect(asked()).toEqual(DEFAULT_PRACTICE);
  expect(speed()).toBe('100');
});

test('a setting changed before the kept ones arrive is not undone by them', async () => {
  await savePractice('tab-a', changed);
  render(<TabView title="Porch Steps" file={file} tabId="tab-a" />);
  // Straight away, before the device has answered.
  fireEvent.click(key('+10%'));
  await act(async () => {
    await loadPractice('tab-a');
  });

  expect(speed()).toBe('110');
  expect(loop()).toBe('No loop');
  expect(await loadPractice('tab-a')).toEqual({ ...DEFAULT_PRACTICE, speed: 110 });
});

test('the tools work when the device gives no storage, and the settings last until the tab is closed', async () => {
  vi.stubGlobal('indexedDB', undefined);
  const first = await openTab('tab-a');
  changeEverything();

  expect(asked()).toEqual(changed);
  expect(speed()).toBe('70');
  expect(loop()).toBe('Loop: bars 3 to 5');
  act(() => {
    player().onSound({ status: 'ready' });
  });
  fireEvent.click(key('Play'));
  expect(sheet.play).toHaveBeenCalledTimes(1);
  first.unmount();

  await openTab('tab-a');
  await act(async () => {
    await loadPractice('tab-a');
  });
  expect(asked()).toEqual(DEFAULT_PRACTICE);
});

test('a tab without a name on the device keeps nothing', async () => {
  const first = await openTab();
  fireEvent.click(key('-10%'));
  first.unmount();

  await openTab();
  expect(speed()).toBe('100');
  expect(await indexedDB.databases()).toEqual([]);
});
