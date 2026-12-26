import * as alphaTab from '@coderline/alphatab';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  createSheet,
  DRAWING_GIVE_UP_AFTER_MS,
  HELD_AFTER_MS,
  JUMP_WAIT_MS,
  readScore,
  STALLED_AFTER_MS,
} from './engine.ts';
import type { Sheet, SheetEvents, SheetLook } from './engine.ts';
import type { Score } from './notes.ts';

// AlphaTabApi only runs in a browser. This stand-in has the events and calls
// the engine uses, and sends errors the way alphaTab 1.9.0 does: api.error
// gets the renderer's errors and also those of the player, such as a SoundFont
// that did not load; renderer.error gets only its own.
const alphaTabApi = vi.hoisted(() => {
  function emitter<T = void>() {
    const listeners: ((value: T) => void)[] = [];
    return {
      on: (listener: (value: T) => void) => listeners.push(listener),
      trigger: (...value: T extends void ? [] : [T]) => listeners.forEach((each) => each(value[0] as T)),
    };
  }
  class AlphaTabApi {
    static made: AlphaTabApi;
    error = emitter();
    postRenderFinished = emitter();
    renderer: { error: ReturnType<typeof emitter<void>>; boundsLookup: unknown } = { error: emitter(), boundsLookup: null };
    soundFontLoad = emitter<{ loaded: number; total: number }>();
    playerReady = emitter();
    playerStateChanged = emitter<{ state: number; stopped: boolean }>();
    playerPositionChanged = emitter<{ currentTick: number; isSeek: boolean }>();
    /** The audio context alphaTab plays through. Chrome makes it suspended until the page has been clicked. */
    context = { state: 'running' };
    player = {
      soundFontLoadFailed: emitter(),
      midiLoadFailed: emitter(),
      output: { context: this.context },
    };
    tickCache: alphaTab.midi.MidiTickLookup | null = null;
    /** How far before tick 0 the tune starts: the length of a grace note it opens with. */
    midiTickShift = 0;
    isReadyForPlayback = false;
    private playerMode: alphaTab.PlayerMode;
    /** Every tick the player was sent to, in order. */
    sought: number[] = [];
    play = vi.fn();
    pause = vi.fn();
    destroy = vi.fn();
    constructor(_host: unknown, private settings: alphaTab.Settings) {
      this.playerMode = settings.player.playerMode;
      this.renderer.error.on(() => this.error.trigger());
      AlphaTabApi.made = this;
      // On a pause alphaTab itself goes to the start of the beat, the first time that beat is played.
      let reached = 0;
      this.playerPositionChanged.on(({ currentTick }) => (reached = currentTick));
      this.playerStateChanged.on(({ state, stopped }) => {
        const beat = this.tickCache?.findBeat(new Set([0]), reached)?.beat;
        if (state === 0 && !stopped && beat) {
          this.tickPosition = this.tickCache!.getBeatStart(beat);
        }
      });
    }
    get tickPosition() {
      return this.sought.at(-1) ?? 0;
    }
    set tickPosition(tick: number) {
      this.sought.push(tick);
    }
    renderScore() {}
    /** alphaTab makes a new player, with a new audio context, only when the player's mode has changed. */
    updateSettings() {
      const mode = this.settings.player.playerMode;
      if (mode === this.playerMode) {
        return;
      }
      this.playerMode = mode;
      this.isReadyForPlayback = false;
      if (mode !== 0) {
        this.context = { state: 'running' };
        this.player.output = { context: this.context };
      }
    }
    drawingFinishes() {
      this.postRenderFinished.trigger();
    }
    soundFontLoadFails() {
      this.error.trigger();
      this.player.soundFontLoadFailed.trigger();
    }
    drawingFails() {
      this.renderer.error.trigger();
    }
  }
  return AlphaTabApi;
});
vi.mock('@coderline/alphatab', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@coderline/alphatab')>()),
  AlphaTabApi: alphaTabApi,
}));

const look: SheetLook = {
  font: 'sans-serif',
  textSize: 14,
  fretSize: 15,
  notation: '#ffffff',
  quiet: '#cccccc',
  staff: '#888888',
  strings: ['#ff0000'],
};
const events = {
  onDrawn: vi.fn<SheetEvents['onDrawn']>(),
  onError: vi.fn<SheetEvents['onError']>(),
  onSound: vi.fn<SheetEvents['onSound']>(),
  onPlaying: vi.fn<SheetEvents['onPlaying']>(),
  onPosition: vi.fn<SheetEvents['onPosition']>(),
  onTimes: vi.fn<SheetEvents['onTimes']>(),
  onHeld: vi.fn<SheetEvents['onHeld']>(),
};
const onError = events.onError;
let score: Score;
let sheet: Sheet;

/** Five bars of four quarter notes' length. alphaTab counts 960 ticks to a quarter note, so 3840 to a bar. */
const BAR = 3840;

function open(alphaTex: string) {
  score = readScore(new TextEncoder().encode(alphaTex), 'alphatex');
  sheet = createSheet(document.createElement('div'), score, 0, look, events);
}

/** The player has the sounds and the notes to play: alphaTab's own table of which bar is played at which tick. */
function playerIsReady() {
  const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(new alphaTab.midi.MidiFile());
  const generator = new alphaTab.midi.MidiFileGenerator(score, new alphaTab.Settings(), handler);
  generator.generate();
  alphaTabApi.made.tickCache = generator.tickLookup;
  alphaTabApi.made.midiTickShift = handler.tickShift;
  alphaTabApi.made.isReadyForPlayback = true;
  alphaTabApi.made.playerReady.trigger();
}

const playerAt = (currentTick: number, isSeek = false) =>
  alphaTabApi.made.playerPositionChanged.trigger({ currentTick, isSeek });

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  open('3.3.4 5.3 7.3 8.3 | r.1 | r.1 | r.1 | 3.3.1');
});

afterEach(() => {
  vi.useRealTimers();
});

test('a SoundFont that does not load is not reported as a failed drawing', () => {
  alphaTabApi.made.soundFontLoadFails();
  expect(onError).not.toHaveBeenCalled();
});

test('a drawing that fails is reported once', () => {
  alphaTabApi.made.drawingFails();
  expect(onError).toHaveBeenCalledTimes(1);
});

test('a first drawing that never finishes is reported as failed, once', () => {
  // alphaTab says nothing when its worker file does not load.
  vi.advanceTimersByTime(DRAWING_GIVE_UP_AFTER_MS - 1);
  expect(onError).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(onError).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(DRAWING_GIVE_UP_AFTER_MS);
  expect(onError).toHaveBeenCalledTimes(1);
});

test.each([
  ['finished', () => alphaTabApi.made.drawingFinishes(), 0],
  ['failed', () => alphaTabApi.made.drawingFails(), 1],
  ['was closed', () => sheet.destroy(), 0],
])('a drawing that %s in time is not reported again later', (_, happens, reports) => {
  happens();
  vi.advanceTimersByTime(DRAWING_GIVE_UP_AFTER_MS);
  expect(onError).toHaveBeenCalledTimes(reports);
});

test('the sounds are reported on their way with how much has arrived, then ready', () => {
  alphaTabApi.made.soundFontLoad.trigger({ loaded: 300, total: 1200 });
  expect(events.onSound).toHaveBeenLastCalledWith({ status: 'loading', percent: 25 });
  // A server that does not say how large the file is.
  alphaTabApi.made.soundFontLoad.trigger({ loaded: 300, total: 0 });
  expect(events.onSound).toHaveBeenLastCalledWith({ status: 'loading', percent: null });

  playerIsReady();
  expect(events.onSound).toHaveBeenLastCalledWith({ status: 'ready' });
});

test('sounds or notes that do not load are reported as failed, and the sounds can be fetched again', () => {
  alphaTabApi.made.soundFontLoadFails();
  expect(events.onSound).toHaveBeenLastCalledWith({ status: 'failed' });

  sheet.loadSound();
  expect(events.onSound).toHaveBeenLastCalledWith({ status: 'loading', percent: null });
  playerIsReady();
  expect(events.onSound).toHaveBeenLastCalledWith({ status: 'ready' });

  alphaTabApi.made.player.midiLoadFailed.trigger();
  expect(events.onSound).toHaveBeenLastCalledWith({ status: 'failed' });
});

test('play does nothing until the player is ready', () => {
  sheet.play();
  expect(alphaTabApi.made.play).not.toHaveBeenCalled();

  playerIsReady();
  sheet.play();
  expect(alphaTabApi.made.play).toHaveBeenCalledTimes(1);
  sheet.pause();
  expect(alphaTabApi.made.pause).toHaveBeenCalledTimes(1);
});

test("alphaTab's change of state is reported as playing or not", () => {
  alphaTabApi.made.playerStateChanged.trigger({ state: alphaTab.synth.PlayerState.Playing, stopped: false });
  expect(events.onPlaying).toHaveBeenLastCalledWith(true);
  alphaTabApi.made.playerStateChanged.trigger({ state: alphaTab.synth.PlayerState.Paused, stopped: false });
  expect(events.onPlaying).toHaveBeenLastCalledWith(false);
});

test('the tick being played is reported as a bar and how far into it', () => {
  playerIsReady();

  playerAt(0);
  expect(events.onPosition).toHaveBeenLastCalledWith(0, 0, false);
  playerAt(BAR - 1);
  expect(events.onPosition).toHaveBeenLastCalledWith(0, BAR - 1, false);
  playerAt(2 * BAR + 960);
  expect(events.onPosition).toHaveBeenLastCalledWith(2, 960, false);
  playerAt(5 * BAR - 1);
  expect(events.onPosition).toHaveBeenLastCalledWith(4, BAR - 1, false);
});

test('once the player is ready, the screen is given when each beat is played', () => {
  expect(events.onTimes).not.toHaveBeenCalled();
  playerIsReady();
  expect(events.onTimes).toHaveBeenCalledExactlyOnceWith(alphaTabApi.made.tickCache);
});

test('a position the player was sent to is told apart from one it played to', () => {
  playerIsReady();

  playerAt(BAR, true);
  expect(events.onPosition).toHaveBeenLastCalledWith(1, 0, true);
  playerAt(BAR + 30);
  expect(events.onPosition).toHaveBeenLastCalledWith(1, 30, false);
});

test('a position that arrives before the notes are loaded is not reported', () => {
  playerAt(0);
  expect(events.onPosition).not.toHaveBeenCalled();
});

test('a repeated bar is reported again the second time it is played', () => {
  open('\\ro 3.3.1 | \\rc 2 5.3.1 | 7.3.1');
  playerIsReady();

  // Bars 1 and 2 are played twice, then bar 3: five bars' length in all.
  const played = [0, 1, 2, 3, 4].map((nth) => {
    playerAt(nth * BAR + 100);
    return events.onPosition.mock.lastCall;
  });
  expect(played).toEqual([
    [0, 100, false],
    [1, 100, false],
    [0, 100, false],
    [1, 100, false],
    [2, 100, false],
  ]);
});

const REPEAT = '\\ro 3.3.4 5.3 7.3 8.3 | \\rc 2 3.3.4 5.3 7.3 8.3 | 7.3.1';
const changeState = (state: alphaTab.synth.PlayerState, stopped = false) =>
  alphaTabApi.made.playerStateChanged.trigger({ state, stopped });

test('a pause in the second time through a repeat stays there, at the start of the beat', () => {
  open(REPEAT);
  playerIsReady();
  changeState(alphaTab.synth.PlayerState.Playing);
  playerAt(3 * BAR + 960 + 100);
  events.onPosition.mockClear();

  changeState(alphaTab.synth.PlayerState.Paused);
  expect(alphaTabApi.made.sought).toEqual([BAR + 960, 3 * BAR + 960]);

  // Both jumps are reported, and the bar keys go on from the second.
  playerAt(BAR + 960, true);
  expect(events.onPosition).not.toHaveBeenCalled();
  playerAt(3 * BAR + 960, true);
  expect(events.onPosition).toHaveBeenCalledExactlyOnceWith(1, 960, true);
});

test('a pause right after a jump stays at the bar that was jumped to', () => {
  playerIsReady();
  changeState(alphaTab.synth.PlayerState.Playing);
  playerAt(960);

  sheet.seekBar(3);
  changeState(alphaTab.synth.PlayerState.Paused);
  expect(alphaTabApi.made.tickPosition).toBe(3 * BAR);
});

test('the end of the tune leaves the player where alphaTab puts it', () => {
  playerIsReady();
  playerAt(5 * BAR - 1);
  changeState(alphaTab.synth.PlayerState.Paused, true);
  expect(alphaTabApi.made.sought).toEqual([]);
});

test('a tune that opens with a grace note starts in its first bar, and goes back there at the end', () => {
  open('5.1{gr} 3.3.4 5.3 7.3 8.3 | 7.3.1');
  playerIsReady();
  // The grace note takes its time from before the first beat, so the tune starts below tick 0.
  const lead = alphaTabApi.made.midiTickShift;
  expect(lead).toBeGreaterThan(0);

  playerAt(-lead);
  expect(events.onPosition).toHaveBeenLastCalledWith(0, -lead, false);
  playerAt(2 * BAR - 1);
  expect(events.onPosition).toHaveBeenLastCalledWith(1, BAR - 1, false);
  // At the end alphaTab stops and goes back to the start.
  changeState(alphaTab.synth.PlayerState.Paused, true);
  playerAt(1 - lead, true);
  expect(events.onPosition).toHaveBeenLastCalledWith(0, 1 - lead, true);
});

test('Restart and the way back to the first bar start at the grace note a tune opens with', () => {
  open('5.1{gr} 3.3.4 5.3 7.3 8.3 | 7.3.1');
  playerIsReady();
  const lead = alphaTabApi.made.midiTickShift;

  sheet.seekBar(1);
  sheet.restart();
  expect(alphaTabApi.made.tickPosition).toBe(-lead);
  playerAt(-lead, true);
  expect(events.onPosition).toHaveBeenLastCalledWith(0, -lead, true);

  sheet.seekBar(1);
  expect(alphaTabApi.made.tickPosition).toBe(BAR);
  sheet.seekBar(0);
  expect(alphaTabApi.made.tickPosition).toBe(-lead);
});

test('a pause at the start of a tune that opens with a grace note stays at the grace note', () => {
  open('5.1{gr} 3.3.4 5.3 7.3 8.3 | 7.3.1');
  playerIsReady();
  const lead = alphaTabApi.made.midiTickShift;

  // Where alphaTab says the player is once it has loaded the notes.
  playerAt(1 - lead, true);
  changeState(alphaTab.synth.PlayerState.Playing);
  changeState(alphaTab.synth.PlayerState.Paused);
  expect([-lead, 1 - lead]).toContain(alphaTabApi.made.tickPosition);
});

test('a pause right after Restart stays at the grace note a tune opens with', () => {
  open('5.1{gr} 3.3.4 5.3 7.3 8.3 | 7.3.1');
  playerIsReady();
  const lead = alphaTabApi.made.midiTickShift;
  changeState(alphaTab.synth.PlayerState.Playing);
  playerAt(BAR + 100);

  sheet.restart();
  changeState(alphaTab.synth.PlayerState.Paused);
  expect(alphaTabApi.made.tickPosition).toBe(-lead);
});

test('the next and previous bars are the ones played next to the current one, and Restart goes to the start', () => {
  open(REPEAT);
  playerIsReady();

  // Played in the order 1 2 1 2 3.
  playerAt(2 * BAR + 100);
  sheet.seekBar(1);
  expect(alphaTabApi.made.tickPosition).toBe(3 * BAR);
  sheet.seekBar(0);
  expect(alphaTabApi.made.tickPosition).toBe(2 * BAR);
  sheet.seekBar(2);
  expect(alphaTabApi.made.tickPosition).toBe(4 * BAR);
  sheet.seekBar(1);
  expect(alphaTabApi.made.tickPosition).toBe(3 * BAR);
  sheet.restart();
  expect(alphaTabApi.made.tickPosition).toBe(0);
  sheet.seekBar(1);
  expect(alphaTabApi.made.tickPosition).toBe(BAR);
});

test('going to a bar sends the player to the tick the bar starts at', () => {
  playerIsReady();

  sheet.seekBar(3);
  sheet.seekBar(0);
  expect(alphaTabApi.made.sought).toEqual([3 * BAR, 0]);
  // A bar the file does not have.
  sheet.seekBar(5);
  expect(alphaTabApi.made.sought).toHaveLength(2);
});

test('a bar chosen before the player is ready is gone to once it is', () => {
  sheet.seekBar(1);
  sheet.seekBar(2);
  expect(alphaTabApi.made.sought).toEqual([]);

  playerIsReady();
  expect(alphaTabApi.made.sought).toEqual([2 * BAR]);
});

test('a bar chosen before the player is ready is not lost when the notes finish loading', () => {
  playerIsReady();
  alphaTabApi.made.isReadyForPlayback = false;
  sheet.seekBar(2);
  // alphaTab goes to the start each time it has loaded the notes, sounds or not.
  playerAt(0, true);
  expect(events.onPosition).not.toHaveBeenCalled();

  alphaTabApi.made.isReadyForPlayback = true;
  alphaTabApi.made.playerReady.trigger();
  playerAt(2 * BAR, true);
  expect(events.onPosition).toHaveBeenCalledExactlyOnceWith(2, 0, true);
});

test('positions from before a jump are dropped until the player reports the jump', () => {
  playerIsReady();
  playerAt(100);
  events.onPosition.mockClear();

  sheet.seekBar(3);
  // Still on its way from the player when the jump was asked for.
  playerAt(200);
  playerAt(300);
  expect(events.onPosition).not.toHaveBeenCalled();

  playerAt(3 * BAR, true);
  expect(events.onPosition).toHaveBeenLastCalledWith(3, 0, true);
  playerAt(3 * BAR + 50);
  expect(events.onPosition).toHaveBeenLastCalledWith(3, 50, false);
});

test('of two jumps made one after the other, only the later one is reported', () => {
  playerIsReady();

  sheet.seekBar(1);
  sheet.seekBar(4);
  playerAt(BAR, true);
  expect(events.onPosition).not.toHaveBeenCalled();
  playerAt(4 * BAR, true);
  expect(events.onPosition).toHaveBeenCalledExactlyOnceWith(4, 0, true);
});

test('a jump the player never reports does not stop positions for long', () => {
  vi.useFakeTimers();
  playerIsReady();

  sheet.seekBar(3);
  playerAt(200);
  expect(events.onPosition).not.toHaveBeenCalled();

  vi.advanceTimersByTime(JUMP_WAIT_MS);
  playerAt(300);
  expect(events.onPosition).toHaveBeenCalledExactlyOnceWith(0, 300, false);
});

test('when the browser holds the sound back, the player is paused again and the screen is told', () => {
  vi.useFakeTimers();
  playerIsReady();
  alphaTabApi.made.context.state = 'suspended';

  sheet.play();
  alphaTabApi.made.playerStateChanged.trigger({ state: alphaTab.synth.PlayerState.Playing, stopped: false });
  vi.advanceTimersByTime(HELD_AFTER_MS - 1);
  expect(events.onHeld).not.toHaveBeenCalled();

  vi.advanceTimersByTime(1);
  expect(events.onHeld).toHaveBeenCalledTimes(1);
  expect(alphaTabApi.made.pause).toHaveBeenCalledTimes(1);
});

test('a browser that starts the sound a moment after Play is not reported as holding it back', () => {
  vi.useFakeTimers();
  playerIsReady();
  alphaTabApi.made.context.state = 'suspended';

  sheet.play();
  alphaTabApi.made.context.state = 'running';
  vi.advanceTimersByTime(HELD_AFTER_MS * 2);
  expect(events.onHeld).not.toHaveBeenCalled();
  expect(alphaTabApi.made.pause).not.toHaveBeenCalled();
});

test('pausing or leaving before the wait is over ends the wait', () => {
  vi.useFakeTimers();
  playerIsReady();
  alphaTabApi.made.context.state = 'suspended';

  sheet.play();
  alphaTabApi.made.playerStateChanged.trigger({ state: alphaTab.synth.PlayerState.Paused, stopped: false });
  vi.advanceTimersByTime(HELD_AFTER_MS * 2);
  expect(events.onHeld).not.toHaveBeenCalled();

  sheet.play();
  sheet.destroy();
  vi.advanceTimersByTime(HELD_AFTER_MS * 2);
  expect(events.onHeld).not.toHaveBeenCalled();
  expect(alphaTabApi.made.destroy).toHaveBeenCalledTimes(1);
});

test('a player that does not move after Play is paused, and the sounds are reported as failed', () => {
  vi.useFakeTimers();
  playerIsReady();

  // alphaTab counts itself as playing although the code that makes the sound never arrived.
  sheet.play();
  changeState(alphaTab.synth.PlayerState.Playing);
  // Being sent to a bar is not moving.
  sheet.seekBar(2);
  playerAt(2 * BAR, true);
  vi.advanceTimersByTime(STALLED_AFTER_MS - 1);
  expect(alphaTabApi.made.pause).not.toHaveBeenCalled();

  vi.advanceTimersByTime(1);
  expect(alphaTabApi.made.pause).toHaveBeenCalledTimes(1);
  expect(events.onSound).toHaveBeenLastCalledWith({ status: 'failed' });
  expect(events.onHeld).not.toHaveBeenCalled();
});

test('after a player that did not move, the sounds are loaded into a new audio context, at the same bar and repeat', () => {
  vi.useFakeTimers();
  open(REPEAT);
  playerIsReady();
  // Bar 2, the second time it is played.
  playerAt(3 * BAR, true);
  sheet.play();
  vi.advanceTimersByTime(STALLED_AFTER_MS);
  const failed = alphaTabApi.made.context;

  // A browser does not fetch the code for the sound again for a context in which that failed.
  sheet.loadSound();
  expect(alphaTabApi.made.context).not.toBe(failed);
  expect(alphaTabApi.made.isReadyForPlayback).toBe(false);
  events.onPosition.mockClear();
  // The new player starts at the beginning.
  playerAt(0, true);
  expect(events.onPosition).not.toHaveBeenCalled();

  playerIsReady();
  expect(events.onSound).toHaveBeenLastCalledWith({ status: 'ready' });
  expect(alphaTabApi.made.tickPosition).toBe(3 * BAR);
  sheet.play();
  expect(alphaTabApi.made.play).toHaveBeenCalledTimes(2);
});

test('a player that moves after Play, or is paused first, is left alone', () => {
  vi.useFakeTimers();
  playerIsReady();

  sheet.play();
  changeState(alphaTab.synth.PlayerState.Playing);
  playerAt(30);
  vi.advanceTimersByTime(STALLED_AFTER_MS * 2);

  sheet.play();
  changeState(alphaTab.synth.PlayerState.Paused);
  vi.advanceTimersByTime(STALLED_AFTER_MS * 2);

  expect(alphaTabApi.made.pause).not.toHaveBeenCalled();
  expect(events.onSound).toHaveBeenLastCalledWith({ status: 'ready' });
});

test('a browser that holds the sound back is not also reported as sounds that failed', () => {
  vi.useFakeTimers();
  playerIsReady();
  alphaTabApi.made.context.state = 'suspended';

  sheet.play();
  vi.advanceTimersByTime(HELD_AFTER_MS + STALLED_AFTER_MS);
  expect(events.onHeld).toHaveBeenCalledTimes(1);
  expect(alphaTabApi.made.pause).toHaveBeenCalledTimes(1);
  expect(events.onSound).toHaveBeenLastCalledWith({ status: 'ready' });
});

test('playing works when alphaTab gives no audio context to look at', () => {
  playerIsReady();
  Object.defineProperty(alphaTabApi.made.player, 'output', {
    get() {
      throw new TypeError('no player yet');
    },
  });

  sheet.play();
  expect(alphaTabApi.made.play).toHaveBeenCalledTimes(1);
});

/** Lays the score out with alphaTab's own renderer, which needs no browser, and gives where it put each bar. */
function layOut() {
  const settings = new alphaTab.Settings();
  settings.core.engine = 'svg';
  const renderer = new alphaTab.rendering.ScoreRenderer(settings);
  renderer.width = 1000;
  renderer.renderScore(score, [0]);
  alphaTabApi.made.renderer.boundsLookup = renderer.boundsLookup;
}

test('every bar of a rest drawn as one bar has the place of that one', () => {
  score.stylesheet.perTrackMultiBarRest = new Set([0]);
  expect(sheet.barRect(2)).toBeNull();
  layOut();

  const [first, rest, second, third, last] = [0, 1, 2, 3, 4].map((bar) => sheet.barRect(bar)!);
  expect(rest.x).toBeGreaterThan(first.x);
  expect(second).toEqual(rest);
  expect(third).toEqual(rest);
  expect(last.x).toBeGreaterThan(rest.x);
});

test('bars of rest drawn one by one each have their own place', () => {
  layOut();
  const places = [0, 1, 2, 3, 4].map((bar) => sheet.barRect(bar)!.x);
  expect(new Set(places).size).toBe(5);
});
