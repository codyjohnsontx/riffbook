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
import { DEFAULT_PRACTICE } from './practice.ts';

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
    playerFinished = emitter();
    playerPositionChanged = emitter<{ currentTick: number; isSeek: boolean; originalTempo?: number }>();
    midiEventsPlayed = emitter<{ events: unknown[] }>();
    /** What alphaTab made of the tab for the player, just before the player gets it. */
    midiLoad = emitter<alphaTab.midi.MidiFile>();
    midiEventsPlayedFilter: number[] = [];
    /** Every speed and every range of ticks the player was given, in order. A range also sends alphaTab's player to its start. */
    speeds: number[] = [];
    ranges: ({ startTick: number; endTick: number } | null)[] = [];
    metronomeVolume = 0;
    countInVolume = 0;
    isLooping = false;
    changeTrackMute = vi.fn<(tracks: { index: number }[], mute: boolean) => void>();
    changeTrackSolo = vi.fn<(tracks: { index: number }[], solo: boolean) => void>();
    /** The audio context alphaTab plays through. Chrome makes it suspended until the page has been clicked. */
    context = { state: 'running' };
    player = {
      soundFontLoadFailed: emitter(),
      midiLoadFailed: emitter(),
      output: { context: this.context },
    };
    /** What the engine gave alphaTab to place its cursor with. */
    customCursorHandler: alphaTab.ICursorHandler | undefined;
    tickCache: alphaTab.midi.MidiTickLookup | null = null;
    /** How far before tick 0 the tune starts: the length of a grace note it opens with. */
    midiTickShift = 0;
    isReadyForPlayback = false;
    private playerMode: alphaTab.PlayerMode;
    /** Every tick the player was sent to, in order. */
    sought: number[] = [];
    /**
     * From Play until its count is over alphaTab is in its count-in, and a pause does not end that. Being
     * sent anywhere then, by a tick, a speed or a range, makes it lose its place. Loading the notes ends it,
     * and leaves the player at the start with no range.
     */
    countingIn = false;
    sentWhileCountingIn: string[] = [];
    range: { startTick: number; endTick: number } | null = null;
    play = vi.fn(() => {
      this.countingIn = this.countInVolume > 0;
    });
    loadMidiForScore = vi.fn(() => {
      this.countingIn = false;
      this.range = null;
      this.sought.push(0);
    });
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
          this.sought.push(this.tickCache!.getBeatStart(beat));
        }
      });
    }
    get tickPosition() {
      return this.sought.at(-1) ?? 0;
    }
    sent(by: string) {
      if (this.countingIn) {
        this.sentWhileCountingIn.push(by);
      }
    }
    set tickPosition(tick: number) {
      this.sent('tick');
      this.sought.push(tick);
    }
    set playbackSpeed(speed: number) {
      this.sent('speed');
      this.speeds.push(speed);
    }
    set playbackRange(range: { startTick: number; endTick: number } | null) {
      this.range = range && { startTick: range.startTick, endTick: range.endTick };
      if (this.range) {
        this.sent('range');
        this.sought.push(this.range.startTick);
      }
      this.ranges.push(this.range);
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
    renderTracks() {}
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
  onTempo: vi.fn<SheetEvents['onTempo']>(),
  onCountIn: vi.fn<SheetEvents['onCountIn']>(),
  onCursor: vi.fn<SheetEvents['onCursor']>(),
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

const playerAt = (currentTick: number, isSeek = false, originalTempo?: number) =>
  alphaTabApi.made.playerPositionChanged.trigger({ currentTick, isSeek, originalTempo });

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  open('3.3.4 5.3 7.3 8.3 | r.1 | r.1 | r.1 | 3.3.1');
});

afterEach(() => {
  vi.useRealTimers();
});

/** One of alphaTab's cursors, standing still, that records where it was put. */
function cursorPiece() {
  return { setBounds: vi.fn(), transitionToX: vi.fn() } as unknown as alphaTab.platform.IContainer & {
    setBounds: ReturnType<typeof vi.fn>;
    transitionToX: ReturnType<typeof vi.fn>;
  };
}

/** Where alphaTab drew a beat, as far as placing a cursor on it reads. */
function boundsOf(beat: alphaTab.model.Beat, x: number) {
  return {
    beat,
    onNotesX: x,
    barBounds: { masterBarBounds: { visualBounds: { x: 0, y: 20, w: 400, h: 90 } } },
  } as unknown as alphaTab.rendering.BeatBounds;
}

const firstBarBeat = (index: number) => score.tracks[0].staves[0].bars[0].voices[0].beats[index];

test('the notes under the cursor are told in the call in which alphaTab places its cursor', () => {
  const handler = alphaTabApi.made.customCursorHandler!;
  const barCursor = cursorPiece();
  const beatCursor = cursorPiece();
  handler.onAttach({ barCursor, beatCursor } as unknown as alphaTab.platform.Cursors);
  expect(events.onCursor).not.toHaveBeenCalled();

  // The third beat of the first bar: fret 7 on the third string.
  handler.placeBarCursor(barCursor, boundsOf(firstBarBeat(2), 150));
  expect(barCursor.setBounds).toHaveBeenCalledExactlyOnceWith(0, 20, 400, 90);
  expect(events.onCursor).toHaveBeenCalledExactlyOnceWith([{ string: 3, fret: 7, dead: false, tied: false }]);
  // The cursor is in its place before the notes are told.
  expect(barCursor.setBounds.mock.invocationCallOrder[0]).toBeLessThan(events.onCursor.mock.invocationCallOrder[0]);
  // A cursor that glides is left to alphaTab, which sets it moving a frame later.
  expect(beatCursor.setBounds).not.toHaveBeenCalled();

  // A rest has nothing under it.
  handler.placeBarCursor(barCursor, boundsOf(score.tracks[0].staves[0].bars[1].voices[0].beats[0], 420));
  expect(events.onCursor).toHaveBeenLastCalledWith([]);
});

test('with swing, the notes under the cursor are those sounding when alphaTab plays its beat', () => {
  // Swung eighth notes on the lowest string under sixteenth notes on the highest. The second eighth is
  // written where the third sixteenth starts, and played a sixth of a beat later.
  open(
    '\\tf triplet-8th \\voice :8 3.6 5.6 3.6 5.6 3.6 5.6 3.6 5.6 ' +
      '\\voice :16 0.1 1.1 2.1 3.1 0.1 1.1 2.1 3.1 0.1 1.1 2.1 3.1 0.1 1.1 2.1 3.1',
  );
  playerIsReady();
  const handler = alphaTabApi.made.customCursorHandler!;
  const thirdSixteenth = score.tracks[0].staves[0].bars[0].voices[1].beats[2];

  handler.placeBarCursor(cursorPiece(), boundsOf(thirdSixteenth, 150));
  expect(events.onCursor).toHaveBeenLastCalledWith([
    { string: 1, fret: 2, dead: false, tied: false },
    { string: 6, fret: 3, dead: false, tied: true },
  ]);
});

test('a change of track puts the old notes out, and only the new track is told from then on', () => {
  open('\\track "One" 3.3.4 5.3 7.3 8.3 \\track "Two" 1.2.4 3.2 5.2 6.2');
  const handler = alphaTabApi.made.customCursorHandler!;
  const barCursor = cursorPiece();
  const beatOf = (track: number) => score.tracks[track].staves[0].bars[0].voices[0].beats[1];
  handler.placeBarCursor(barCursor, boundsOf(beatOf(0), 110));
  expect(events.onCursor).toHaveBeenLastCalledWith([{ string: 3, fret: 5, dead: false, tied: false }]);

  sheet.showTrack(1);
  expect(events.onCursor).toHaveBeenLastCalledWith([]);

  // While the new track is being drawn alphaTab still places the cursor on the old drawing.
  handler.placeBarCursor(barCursor, boundsOf(beatOf(0), 110));
  expect(events.onCursor).toHaveBeenLastCalledWith([]);

  handler.placeBarCursor(barCursor, boundsOf(beatOf(1), 110));
  expect(events.onCursor).toHaveBeenLastCalledWith([{ string: 2, fret: 3, dead: false, tied: false }]);
});

test('the beat cursor is still moved the way alphaTab moves it', () => {
  const handler = alphaTabApi.made.customCursorHandler!;
  const beatCursor = cursorPiece();

  handler.placeBeatCursor(beatCursor, boundsOf(firstBarBeat(0), 60), 60);
  expect(beatCursor.setBounds).toHaveBeenLastCalledWith(60, 20, 1, 90);
  const toEndOfBeat = alphaTab.midi.MidiTickLookupFindBeatResultCursorMode.ToEndOfBeat;
  handler.transitionBeatCursor(beatCursor, boundsOf(firstBarBeat(0), 60), 60, 100, 500, toEndOfBeat);
  expect(beatCursor.transitionToX).toHaveBeenLastCalledWith(500, 100);
  // Neither tells the notes: that is done once for each beat, when the cursor is placed.
  expect(events.onCursor).not.toHaveBeenCalled();
});

test('with reduced motion the beat cursor is moved in the same call as the notes are told, not a frame later', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('prefers-reduced-motion') }));
  open('3.3.4 5.3 7.3 8.3 | r.1');
  vi.unstubAllGlobals();
  const handler = alphaTabApi.made.customCursorHandler!;
  const barCursor = cursorPiece();
  const beatCursor = cursorPiece();
  handler.onAttach({ barCursor, beatCursor } as unknown as alphaTab.platform.Cursors);

  handler.placeBarCursor(barCursor, boundsOf(firstBarBeat(1), 110));
  expect(beatCursor.setBounds).toHaveBeenCalledExactlyOnceWith(110, 20, 1, 90);
  expect(beatCursor.setBounds.mock.invocationCallOrder[0]).toBeLessThan(events.onCursor.mock.invocationCallOrder[0]);
  expect(events.onCursor).toHaveBeenCalledExactlyOnceWith([{ string: 3, fret: 5, dead: false, tied: false }]);

  // Once alphaTab has taken its cursors away there is none to move, and the notes are still told.
  handler.onDetach({ barCursor, beatCursor } as unknown as alphaTab.platform.Cursors);
  handler.placeBarCursor(barCursor, boundsOf(firstBarBeat(2), 150));
  expect(beatCursor.setBounds).toHaveBeenCalledTimes(1);
  expect(events.onCursor).toHaveBeenLastCalledWith([{ string: 3, fret: 7, dead: false, tied: false }]);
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

// ---- Practice: speed, loop, metronome, count-in, mute and solo.

const practice = (changes: Partial<typeof DEFAULT_PRACTICE>) => ({ ...DEFAULT_PRACTICE, ...changes });

test('the speed is given to the player as a share of the tempo, and only when it changes', () => {
  playerIsReady();

  sheet.setPractice(practice({ speed: 50 }));
  sheet.setPractice(practice({ speed: 50, metronome: true }));
  sheet.setPractice(practice({ speed: 125, metronome: true }));
  // alphaTab moves the player each time it is given a speed, so the one it has is not given again.
  expect(alphaTabApi.made.speeds).toEqual([0.5, 1.25]);
});

test('the metronome and the count-in are switched on and off in the player', () => {
  sheet.setPractice(practice({ metronome: true }));
  expect([alphaTabApi.made.metronomeVolume, alphaTabApi.made.countInVolume]).toEqual([1, 0]);

  sheet.setPractice(practice({ metronome: true, countIn: true }));
  expect([alphaTabApi.made.metronomeVolume, alphaTabApi.made.countInVolume]).toEqual([1, 1]);

  sheet.setPractice(practice({}));
  expect([alphaTabApi.made.metronomeVolume, alphaTabApi.made.countInVolume]).toEqual([0, 0]);
});

test('a loop is given to the player as the ticks of its bars, to be played over and over', () => {
  playerIsReady();

  sheet.setPractice(practice({ loop: { from: 1, to: 2 } }));
  expect(alphaTabApi.made.ranges).toEqual([{ startTick: BAR, endTick: 3 * BAR }]);
  expect(alphaTabApi.made.isLooping).toBe(true);

  // Another setting changes: the loop is not given again, which would send the player back to its start.
  sheet.setPractice(practice({ loop: { from: 1, to: 2 }, speed: 80 }));
  expect(alphaTabApi.made.ranges).toHaveLength(1);

  sheet.setPractice(practice({ speed: 80 }));
  expect(alphaTabApi.made.ranges).toEqual([{ startTick: BAR, endTick: 3 * BAR }, null]);
  expect(alphaTabApi.made.isLooping).toBe(false);
});

test('a loop set before the player is ready is given to it once it is', () => {
  sheet.setPractice(practice({ loop: { from: 3, to: 4 } }));
  expect(alphaTabApi.made.ranges).toEqual([]);

  playerIsReady();
  expect(alphaTabApi.made.ranges).toEqual([{ startTick: 3 * BAR, endTick: 5 * BAR }]);
  // alphaTab's player goes to the start of the loop by itself, and reports it.
  playerAt(3 * BAR, true);
  expect(events.onPosition).toHaveBeenCalledExactlyOnceWith(3, 0, true);

  // The notes are loaded again: the loop is still the player's, and is not given again.
  alphaTabApi.made.playerReady.trigger();
  expect(alphaTabApi.made.ranges).toHaveLength(1);
});

test('a loop set after a bar was chosen, before the player is ready, starts at its first bar', () => {
  sheet.seekBar(4);
  sheet.setPractice(practice({ loop: { from: 1, to: 4 } }));

  playerIsReady();
  expect(alphaTabApi.made.range).toEqual({ startTick: BAR, endTick: 5 * BAR });
  expect(alphaTabApi.made.tickPosition).toBe(BAR);
  playerAt(BAR, true);
  expect(events.onPosition).toHaveBeenCalledExactlyOnceWith(1, 0, true);
});

test('a bar chosen after a loop was set, before the player is ready, is gone to once it is', () => {
  sheet.setPractice(practice({ loop: { from: 1, to: 4 } }));
  sheet.seekBar(3);
  // Another setting is not a new loop.
  sheet.setPractice(practice({ loop: { from: 1, to: 4 }, metronome: true }));

  playerIsReady();
  expect(alphaTabApi.made.range).toEqual({ startTick: BAR, endTick: 5 * BAR });
  expect(alphaTabApi.made.tickPosition).toBe(3 * BAR);
});

test('a loop set and ended before the player is ready leaves the player at the bar it went to', () => {
  sheet.seekBar(4);
  sheet.setPractice(practice({ loop: { from: 1, to: 2 } }));
  sheet.setPractice(practice({}));

  playerIsReady();
  expect(alphaTabApi.made.range).toBeNull();
  expect(alphaTabApi.made.tickPosition).toBe(BAR);
});

test('a repeat inside a loop is played with its repeats', () => {
  open(REPEAT);
  playerIsReady();

  // Bars 1 and 2 are played twice, then bar 3. A loop of both plays all four times through.
  sheet.setPractice(practice({ loop: { from: 0, to: 1 } }));
  expect(alphaTabApi.made.ranges.at(-1)).toEqual({ startTick: 0, endTick: 4 * BAR });

  // A loop of bars 2 and 3 starts the second time bar 2 is played, so it never goes back to bar 1.
  sheet.setPractice(practice({ loop: { from: 1, to: 2 } }));
  expect(alphaTabApi.made.ranges.at(-1)).toEqual({ startTick: 3 * BAR, endTick: 5 * BAR });
});

test('a loop changed while playing plays on from the first bar of the new loop', () => {
  playerIsReady();
  changeState(alphaTab.synth.PlayerState.Playing);
  sheet.setPractice(practice({ loop: { from: 0, to: 1 } }));
  playerAt(0, true);
  playerAt(BAR + 100);
  events.onPosition.mockClear();

  sheet.setPractice(practice({ loop: { from: 3, to: 4 } }));
  expect(alphaTabApi.made.ranges.at(-1)).toEqual({ startTick: 3 * BAR, endTick: 5 * BAR });
  // Still on its way from the old loop when the new one was set.
  playerAt(BAR + 200);
  expect(events.onPosition).not.toHaveBeenCalled();

  playerAt(3 * BAR, true);
  playerAt(3 * BAR + 50);
  expect(events.onPosition.mock.calls).toEqual([
    [3, 0, true],
    [3, 50, false],
  ]);
});

test('at the end of a loop the player is reported back at its first bar', () => {
  playerIsReady();
  sheet.setPractice(practice({ loop: { from: 1, to: 2 } }));
  playerAt(BAR, true);
  playerAt(3 * BAR - 10);
  expect(events.onPosition).toHaveBeenLastCalledWith(2, BAR - 10, false);

  // alphaTab jumps back by itself.
  playerAt(BAR, true);
  expect(events.onPosition).toHaveBeenLastCalledWith(1, 0, true);
});

test('the end of a loop is not reported as the bar after it, and a pause there stays in the loop', () => {
  playerIsReady();
  changeState(alphaTab.synth.PlayerState.Playing);
  sheet.setPractice(practice({ loop: { from: 1, to: 2 } }));
  playerAt(BAR, true, 96);
  playerAt(3 * BAR - 10, false, 96);
  events.onPosition.mockClear();
  events.onTempo.mockClear();

  // alphaTab reports the tick it reached before it goes back. The bar after the loop starts there, here with a tempo of its own.
  playerAt(3 * BAR, false, 132);
  playerAt(3 * BAR + 40, false, 132);
  expect(events.onPosition).not.toHaveBeenCalled();
  expect(events.onTempo).not.toHaveBeenCalled();
  playerAt(BAR, true, 96);
  expect(events.onPosition).toHaveBeenCalledExactlyOnceWith(1, 0, true);

  playerAt(3 * BAR - 10, false, 96);
  playerAt(3 * BAR, false, 96);
  changeState(alphaTab.synth.PlayerState.Paused);
  expect(alphaTabApi.made.tickPosition).toBe(2 * BAR);
});

test('the tempo of the bar after a loop, which reaches the player just before the loop ends, is not reported', () => {
  playerIsReady();
  changeState(alphaTab.synth.PlayerState.Playing);
  sheet.setPractice(practice({ loop: { from: 1, to: 2 } }));
  playerAt(BAR, true, 96);
  events.onTempo.mockClear();

  // A change of tempo is given to the player 5 milliseconds early: 8 ticks at 96 beats a minute.
  playerAt(3 * BAR - 9, false, 96);
  playerAt(3 * BAR - 8, false, 132);
  playerAt(3 * BAR - 1, false, 132);
  expect(events.onTempo).not.toHaveBeenCalled();
  expect(events.onPosition).toHaveBeenLastCalledWith(2, BAR - 1, false);

  // Without a loop the player goes on into that bar, and its tempo is reported.
  sheet.setPractice(practice({}));
  playerAt(3 * BAR - 1, false, 132);
  expect(events.onTempo).toHaveBeenCalledExactlyOnceWith(132);
});

test('a speed changed while playing leaves the player where it is', () => {
  playerIsReady();
  changeState(alphaTab.synth.PlayerState.Playing);
  playerAt(2 * BAR + 100);

  sheet.setPractice(practice({ speed: 60 }));
  expect(alphaTabApi.made.speeds).toEqual([0.6]);
  expect(alphaTabApi.made.sought).toEqual([]);
  // alphaTab reports the same place again, as a jump.
  playerAt(2 * BAR + 100, true);
  expect(events.onPosition).toHaveBeenLastCalledWith(2, 100, true);
});

test('with a loop, Restart goes to its first bar and bars outside it are not gone to', () => {
  playerIsReady();
  // alphaTab's player goes to the start of the loop by itself.
  sheet.setPractice(practice({ loop: { from: 1, to: 3 } }));

  sheet.seekBar(2);
  expect(alphaTabApi.made.sought).toEqual([BAR, 2 * BAR]);
  sheet.seekBar(0);
  sheet.seekBar(4);
  expect(alphaTabApi.made.sought).toEqual([BAR, 2 * BAR]);

  sheet.restart();
  expect(alphaTabApi.made.sought).toEqual([BAR, 2 * BAR, BAR]);
});

test('in a loop over a repeat, a bar is gone to at a time it is played inside the loop', () => {
  open(REPEAT);
  playerIsReady();
  // Bars 2 and 3: the second time bar 2 is played, then bar 3.
  sheet.setPractice(practice({ loop: { from: 1, to: 2 } }));

  sheet.seekBar(2);
  sheet.seekBar(1);
  expect(alphaTabApi.made.sought).toEqual([3 * BAR, 4 * BAR, 3 * BAR]);
  sheet.restart();
  expect(alphaTabApi.made.tickPosition).toBe(3 * BAR);
});

/** Which tracks are muted or soloed after everything the player was told. */
function switchedOn(calls: [{ index: number }[], boolean][]) {
  const on = new Set<number>();
  for (const [tracks, yes] of calls) {
    for (const track of tracks) {
      if (yes) {
        on.add(track.index);
      } else {
        on.delete(track.index);
      }
    }
  }
  return [...on].sort();
}
const mutedNow = () => switchedOn(alphaTabApi.made.changeTrackMute.mock.calls);
const soloedNow = () => switchedOn(alphaTabApi.made.changeTrackSolo.mock.calls);

const THREE_TRACKS = '\\track "One" 3.3.1 | 3.3.1 \\track "Two" 5.3.1 | 5.3.1 \\track "Three" 7.3.1 | 7.3.1';

test('tracks are muted and soloed together, and changed one at a time', () => {
  open(THREE_TRACKS);
  playerIsReady();

  sheet.setPractice(practice({ muted: [1], soloed: [0, 2] }));
  expect(mutedNow()).toEqual([1]);
  expect(soloedNow()).toEqual([0, 2]);

  // A track can be both: alphaTab keeps a muted track silent whether it is soloed or not.
  sheet.setPractice(practice({ muted: [1, 2], soloed: [0, 2] }));
  expect(mutedNow()).toEqual([1, 2]);
  expect(soloedNow()).toEqual([0, 2]);

  sheet.setPractice(practice({ muted: [2], soloed: [] }));
  expect(mutedNow()).toEqual([2]);
  expect(soloedNow()).toEqual([]);
});

test('mutes and solos set before the player is ready are given to it once it is', () => {
  open(THREE_TRACKS);
  sheet.setPractice(practice({ muted: [0], soloed: [2] }));
  // The player would forget them.
  expect(alphaTabApi.made.changeTrackMute).not.toHaveBeenCalled();
  expect(alphaTabApi.made.changeTrackSolo).not.toHaveBeenCalled();

  playerIsReady();
  expect(mutedNow()).toEqual([0]);
  expect(soloedNow()).toEqual([2]);
});

test('a setting that leaves the mutes and solos as they are tells the player nothing about them', () => {
  open(THREE_TRACKS);
  playerIsReady();
  sheet.setPractice(practice({ muted: [1] }));
  const told = alphaTabApi.made.changeTrackMute.mock.calls.length;

  sheet.setPractice(practice({ muted: [1], speed: 70 }));
  expect(alphaTabApi.made.changeTrackMute).toHaveBeenCalledTimes(told);
});

test("the tab's tempo where the player is gets reported each time it changes", () => {
  playerIsReady();

  playerAt(0, true, 96);
  playerAt(100, false, 96);
  expect(events.onTempo).toHaveBeenCalledExactlyOnceWith(96);

  // A change of tempo in the tab.
  playerAt(2 * BAR, false, 132);
  expect(events.onTempo).toHaveBeenLastCalledWith(132);
  // Back in the slower part, by a jump.
  playerAt(0, true, 96);
  expect(events.onTempo).toHaveBeenLastCalledWith(96);
  expect(events.onTempo).toHaveBeenCalledTimes(3);
});

test('a change of tempo reaches the player a moment early, so that a count-in at its bar has the new tempo', () => {
  const file = new alphaTab.midi.MidiFile();
  const tempos = [
    [0, 96],
    [2 * BAR, 132],
  ].map(([tick, beatsPerMinute]) => Object.assign(new alphaTab.midi.TempoChangeEvent(tick, 0), { beatsPerMinute }));
  tempos.forEach((tempo) => file.addEvent(tempo));
  file.addEvent(new alphaTab.midi.NoteOnEvent(0, 2 * BAR, 0, 60, 100));

  alphaTabApi.made.midiLoad.trigger(file);

  // 5 milliseconds at 96 beats a minute is 8 ticks. The first tempo and the notes stay where they are.
  expect(file.events.map((event) => [event.type, event.tick])).toEqual([
    [alphaTab.midi.MidiEventType.TempoChange, 0],
    [alphaTab.midi.MidiEventType.TempoChange, 2 * BAR - 8],
    [alphaTab.midi.MidiEventType.NoteOn, 2 * BAR],
  ]);
});

const click = (beat: number) => new alphaTab.midi.AlphaTabMetronomeEvent(0, beat * 960, beat, 960, 500);
const clicksHeard = (...beats: number[]) => alphaTabApi.made.midiEventsPlayed.trigger({ events: beats.map(click) });

test('the beats of the count-in are reported as they are heard, until the player moves', () => {
  vi.useFakeTimers();
  playerIsReady();
  sheet.setPractice(practice({ countIn: true }));
  expect(alphaTabApi.made.midiEventsPlayedFilter).toEqual([alphaTab.midi.MidiEventType.AlphaTabMetronome]);

  sheet.play();
  changeState(alphaTab.synth.PlayerState.Playing);
  clicksHeard(0);
  vi.advanceTimersByTime(1500);
  expect(events.onCountIn.mock.calls).toEqual([[1], [2], [3], [4]]);

  // The count is over: alphaTab puts the player where it was and plays.
  playerAt(0, true);
  expect(events.onCountIn).toHaveBeenLastCalledWith(null);
  expect(events.onCountIn).toHaveBeenCalledTimes(5);
});

// A beat at 120 BPM lasts 500 ms. The clicks are heard that far apart divided by the speed.
test.each([25, 70, 100, 135, 150])('at %i%% each beat of the count-in is shown with its click', (speed) => {
  vi.useFakeTimers();
  playerIsReady();
  sheet.setPractice(practice({ countIn: true, speed }));
  sheet.play();
  clicksHeard(0);
  const beatMs = 500 / (speed / 100);
  for (const beat of [2, 3, 4]) {
    vi.advanceTimersByTime(beatMs - 5);
    expect(events.onCountIn).toHaveBeenLastCalledWith(beat - 1);
    vi.advanceTimersByTime(5 + 1);
    // alphaTab's own report of a later click comes at another time, and changes nothing.
    clicksHeard(beat - 1);
    expect(events.onCountIn).toHaveBeenLastCalledWith(beat);
  }
  // The report that the count is over can come a little late. No fifth beat is shown until then.
  vi.advanceTimersByTime(beatMs * 2);
  expect(events.onCountIn).toHaveBeenCalledTimes(4);
});

test.each([
  { place: 'the third beat of a bar', alphaTex: ':4 3.3 5.3 7.3 8.3 | r.1', tick: 1920, beats: [1, 2, 3, 4, 1, 2] },
  { place: 'a bar of three beats', alphaTex: '\\ts 3 4 :4 3.3 5.3 7.3 | r.2 {d}', tick: 0, beats: [1, 2, 3] },
  {
    place: 'after the last beat, before a bar of three',
    alphaTex: ':4 3.3 5.3 7.3 :8 8.3 8.3 | \\ts 3 4 r.2 {d}',
    tick: 3360,
    beats: [1, 2, 3],
  },
])('the count-in from $place shows the beats alphaTab clicks', ({ alphaTex, tick, beats }) => {
  vi.useFakeTimers();
  open(alphaTex);
  playerIsReady();
  sheet.setPractice(practice({ countIn: true }));
  // alphaTab reports a place as the tick after it.
  playerAt(tick + 1, true);
  alphaTabApi.made.sought.push(tick + 1);
  sheet.play();
  clicksHeard(0);
  vi.advanceTimersByTime(10_000);
  expect(events.onCountIn.mock.calls).toEqual(beats.map((beat) => [beat]));
});

test('clicks of the metronome while playing are not counted', () => {
  playerIsReady();
  sheet.setPractice(practice({ countIn: true, metronome: true }));
  sheet.play();
  clicksHeard(0);
  playerAt(10);
  events.onCountIn.mockClear();

  clicksHeard(1);
  clicksHeard(2);
  expect(events.onCountIn).not.toHaveBeenCalled();
});

test('without a count-in the clicks of the metronome are not counted', () => {
  playerIsReady();
  sheet.setPractice(practice({ metronome: true }));
  sheet.play();
  clicksHeard(0);
  expect(events.onCountIn).not.toHaveBeenCalled();
});

test('a jump reported late, after Play, does not end a count-in that has not begun', () => {
  playerIsReady();
  sheet.setPractice(practice({ countIn: true }));
  sheet.seekBar(2);
  sheet.play();
  // The jump made just before Play is reported now.
  playerAt(2 * BAR, true);
  clicksHeard(0);
  expect(events.onCountIn.mock.calls).toEqual([[1]]);
});

test('a pause during the count-in ends it', () => {
  vi.useFakeTimers();
  playerIsReady();
  sheet.setPractice(practice({ countIn: true }));
  sheet.play();
  changeState(alphaTab.synth.PlayerState.Playing);
  clicksHeard(0);

  changeState(alphaTab.synth.PlayerState.Paused);
  expect(events.onCountIn).toHaveBeenLastCalledWith(null);
  clicksHeard(1);
  vi.advanceTimersByTime(10_000);
  expect(events.onCountIn).toHaveBeenCalledTimes(2);
});

/** Plays from the start of a bar with the count-in on, up to the first beat of the count. */
function countInAt(bar: number, changes: Partial<typeof DEFAULT_PRACTICE> = {}) {
  playerIsReady();
  sheet.setPractice(practice({ countIn: true, ...changes }));
  sheet.seekBar(bar);
  playerAt(bar * BAR, true);
  sheet.play();
  changeState(alphaTab.synth.PlayerState.Playing);
  clicksHeard(0);
  alphaTabApi.made.sought.length = 0;
}
/** The count is over: alphaTab reports the place it plays from, as a jump. */
function countEnds(tick: number) {
  alphaTabApi.made.countingIn = false;
  playerAt(tick, true);
}

test('a speed changed during the count-in is given to the player once the count is over', () => {
  countInAt(4);
  sheet.setPractice(practice({ countIn: true, speed: 90 }));
  sheet.setPractice(practice({ countIn: true, speed: 80 }));
  expect(alphaTabApi.made.speeds).toEqual([]);

  countEnds(4 * BAR);
  expect(alphaTabApi.made.speeds).toEqual([0.8]);
  expect(alphaTabApi.made.sought).toEqual([]);
  expect(alphaTabApi.made.sentWhileCountingIn).toEqual([]);
  expect(events.onPosition).toHaveBeenLastCalledWith(4, 0, true);
});

test('a bar chosen, or Restart, during the count-in is gone to once the count is over', () => {
  countInAt(1);
  events.onPosition.mockClear();
  sheet.seekBar(3);
  expect(alphaTabApi.made.sought).toEqual([]);
  countEnds(BAR);
  expect(alphaTabApi.made.sought).toEqual([3 * BAR]);
  // The screen already shows the bar that was chosen, and is not sent back to the old one.
  expect(events.onPosition).not.toHaveBeenCalled();
  playerAt(3 * BAR, true);
  expect(events.onPosition).toHaveBeenCalledExactlyOnceWith(3, 0, true);

  changeState(alphaTab.synth.PlayerState.Paused);
  sheet.play();
  clicksHeard(0);
  sheet.restart();
  countEnds(3 * BAR);
  expect(alphaTabApi.made.tickPosition).toBe(0);
  expect(alphaTabApi.made.sentWhileCountingIn).toEqual([]);
});

test('a loop set or ended during the count-in is given to the player once the count is over', () => {
  countInAt(4);
  sheet.setPractice(practice({ countIn: true, loop: { from: 1, to: 2 } }));
  expect(alphaTabApi.made.ranges).toEqual([]);
  countEnds(4 * BAR);
  expect(alphaTabApi.made.range).toEqual({ startTick: BAR, endTick: 3 * BAR });
  expect(alphaTabApi.made.tickPosition).toBe(BAR);
  playerAt(BAR, true);

  changeState(alphaTab.synth.PlayerState.Paused);
  sheet.play();
  clicksHeard(0);
  sheet.setPractice(practice({ countIn: true }));
  countEnds(BAR);
  expect(alphaTabApi.made.range).toBeNull();
  expect(alphaTabApi.made.isLooping).toBe(false);
  expect(alphaTabApi.made.sentWhileCountingIn).toEqual([]);
});

test('a pause during the count-in takes the player out of it, at the same place with the same loop', () => {
  countInAt(2, { loop: { from: 1, to: 3 } });
  changeState(alphaTab.synth.PlayerState.Paused);

  expect(alphaTabApi.made.countingIn).toBe(false);
  expect(alphaTabApi.made.range).toEqual({ startTick: BAR, endTick: 4 * BAR });
  expect(alphaTabApi.made.isLooping).toBe(true);
  expect(alphaTabApi.made.tickPosition).toBe(2 * BAR);

  // What is chosen from now on is not held back.
  sheet.seekBar(3);
  expect(alphaTabApi.made.tickPosition).toBe(3 * BAR);
  sheet.setPractice(practice({ countIn: true, loop: { from: 1, to: 3 }, speed: 70 }));
  expect(alphaTabApi.made.speeds).toEqual([0.7]);
  expect(alphaTabApi.made.sentWhileCountingIn).toEqual([]);
});

test('what was chosen during the count-in is used when it is paused', () => {
  countInAt(4, { loop: { from: 3, to: 4 } });
  sheet.setPractice(practice({ countIn: true, speed: 50 }));
  sheet.seekBar(1);
  changeState(alphaTab.synth.PlayerState.Paused);

  expect(alphaTabApi.made.speeds).toEqual([0.5]);
  expect(alphaTabApi.made.range).toBeNull();
  expect(alphaTabApi.made.isLooping).toBe(false);
  expect(alphaTabApi.made.tickPosition).toBe(BAR);
  expect(alphaTabApi.made.sentWhileCountingIn).toEqual([]);
});

test('a pause during the count-in in the second time through a repeat stays there', () => {
  open(REPEAT);
  playerIsReady();
  sheet.setPractice(practice({ countIn: true }));
  playerAt(3 * BAR + 960, true);
  sheet.play();
  clicksHeard(0);

  changeState(alphaTab.synth.PlayerState.Paused);
  expect(alphaTabApi.made.tickPosition).toBe(3 * BAR + 960);
  expect(alphaTabApi.made.sentWhileCountingIn).toEqual([]);
});

test('the report that the notes were loaded again does not end a count-in begun since', () => {
  countInAt(1);
  changeState(alphaTab.synth.PlayerState.Paused);
  sheet.play();
  changeState(alphaTab.synth.PlayerState.Paused, true);
  changeState(alphaTab.synth.PlayerState.Playing);
  events.onCountIn.mockClear();

  clicksHeard(0);
  expect(events.onCountIn).toHaveBeenCalledExactlyOnceWith(1);
  expect(alphaTabApi.made.loadMidiForScore).toHaveBeenCalledTimes(1);
});

test('Restart in a loop replaces a bar that waits for the sounds or for the end of the count-in', () => {
  const looped = { loop: { from: 1, to: 3 } };
  sheet.setPractice(practice(looped));
  sheet.seekBar(3);
  sheet.restart();
  playerIsReady();
  expect(alphaTabApi.made.tickPosition).toBe(BAR);

  countInAt(2, looped);
  sheet.seekBar(3);
  sheet.restart();
  countEnds(2 * BAR);
  expect(alphaTabApi.made.sought).toEqual([BAR]);
  expect(alphaTabApi.made.sentWhileCountingIn).toEqual([]);
});

test('Restart in a loop over a repeat goes to the first time its first bar is played', () => {
  open(REPEAT);
  playerIsReady();
  sheet.setPractice(practice({ loop: { from: 0, to: 1 } }));
  playerAt(0, true);
  playerAt(3 * BAR + 100);

  sheet.restart();
  expect(alphaTabApi.made.tickPosition).toBe(0);
});

test('the metronome switched during the count-in leaves the count as loud as it was until it is over', () => {
  countInAt(1, { metronome: true });
  sheet.setPractice(practice({ countIn: true }));
  // alphaTab plays the count on the metronome's channel, so a volume of 0 would silence the rest of it.
  expect(alphaTabApi.made.metronomeVolume).toBe(1);
  countEnds(BAR);
  expect(alphaTabApi.made.metronomeVolume).toBe(0);

  changeState(alphaTab.synth.PlayerState.Paused);
  sheet.play();
  clicksHeard(0);
  sheet.setPractice(practice({ countIn: true, metronome: true }));
  expect(alphaTabApi.made.metronomeVolume).toBe(0);
  changeState(alphaTab.synth.PlayerState.Paused);
  expect(alphaTabApi.made.metronomeVolume).toBe(1);
});

test('a count-in that lasts longer than the wait for a player that does not move is left to finish', () => {
  vi.useFakeTimers();
  playerIsReady();
  sheet.setPractice(practice({ countIn: true, speed: 25 }));

  // Four beats of two seconds. alphaTab reports no position until they are over.
  sheet.play();
  changeState(alphaTab.synth.PlayerState.Playing);
  clicksHeard(0);
  vi.advanceTimersByTime(8000);
  expect(alphaTabApi.made.pause).not.toHaveBeenCalled();
  expect(events.onSound).toHaveBeenLastCalledWith({ status: 'ready' });
  expect(events.onCountIn).toHaveBeenLastCalledWith(4);
});

test('a player that does not even start the count-in is reported as failed until the sounds are fetched again', () => {
  vi.useFakeTimers();
  playerIsReady();
  sheet.setPractice(practice({ countIn: true }));
  sheet.play();
  changeState(alphaTab.synth.PlayerState.Playing);
  vi.advanceTimersByTime(STALLED_AFTER_MS);
  expect(alphaTabApi.made.pause).toHaveBeenCalledTimes(1);

  // The pause ends the count-in by loading the notes again, and alphaTab then says it is ready.
  changeState(alphaTab.synth.PlayerState.Paused);
  expect(alphaTabApi.made.loadMidiForScore).toHaveBeenCalledTimes(1);
  alphaTabApi.made.playerReady.trigger();
  expect(events.onSound).toHaveBeenLastCalledWith({ status: 'failed' });

  sheet.loadSound();
  playerIsReady();
  expect(events.onSound).toHaveBeenLastCalledWith({ status: 'ready' });
});

test('the player made when the sounds are fetched again gets the loop, the mutes and the solos, and stays at its bar', () => {
  open('\\track "One" 3.3.1 | r.1 | r.1 | r.1 \\track "Two" 5.3.1 | r.1 | r.1 | r.1');
  playerIsReady();
  sheet.setPractice(practice({ loop: { from: 1, to: 3 }, muted: [1], soloed: [0] }));
  sheet.seekBar(2);
  alphaTabApi.made.soundFontLoadFails();
  sheet.loadSound();
  // The new player knows nothing of them.
  alphaTabApi.made.range = null;
  alphaTabApi.made.changeTrackMute.mockClear();
  alphaTabApi.made.changeTrackSolo.mockClear();

  playerIsReady();
  expect(alphaTabApi.made.range).toEqual({ startTick: BAR, endTick: 4 * BAR });
  expect(alphaTabApi.made.isLooping).toBe(true);
  expect(mutedNow()).toEqual([1]);
  expect(soloedNow()).toEqual([0]);
  expect(alphaTabApi.made.tickPosition).toBe(2 * BAR);
});

test('a loop from the first bar starts at the grace note a tune opens with', () => {
  open('5.1{gr} 3.3.4 5.3 7.3 8.3 | 7.3.1 | 7.3.1');
  playerIsReady();
  const lead = alphaTabApi.made.midiTickShift;
  expect(lead).toBeGreaterThan(0);

  sheet.setPractice(practice({ loop: { from: 0, to: 1 } }));
  expect(alphaTabApi.made.range).toEqual({ startTick: -lead, endTick: 2 * BAR });
  // Every other bar starts on its own first tick.
  sheet.setPractice(practice({ loop: { from: 1, to: 2 } }));
  expect(alphaTabApi.made.range).toEqual({ startTick: BAR, endTick: 3 * BAR });
});

test('the count-in before a grace note that opens a tune counts the beats of the first bar', () => {
  vi.useFakeTimers();
  open('\\ts 3 4 5.1{gr} :4 3.3 5.3 7.3 | r.2 {d}');
  playerIsReady();
  sheet.setPractice(practice({ countIn: true }));
  sheet.restart();
  expect(alphaTabApi.made.tickPosition).toBeLessThan(0);

  sheet.play();
  clicksHeard(0);
  vi.advanceTimersByTime(10_000);
  expect(events.onCountIn.mock.calls).toEqual([[1], [2], [3]]);
});

const playerState = (state: alphaTab.synth.PlayerState, stopped = false) =>
  alphaTabApi.made.playerStateChanged.trigger({ state, stopped });
/** The range of ticks the player has now. */
const rangeNow = () => alphaTabApi.made.ranges.at(-1);

test('bars are played once, as the ticks of those bars without a loop, and their end is told once', () => {
  playerIsReady();
  const ended = vi.fn();

  sheet.playBars({ from: 1, to: 2 }, ended);
  expect(rangeNow()).toEqual({ startTick: BAR, endTick: 3 * BAR });
  expect(alphaTabApi.made.isLooping).toBe(false);
  expect(alphaTabApi.made.play).toHaveBeenCalledOnce();
  playerState(alphaTab.synth.PlayerState.Playing);
  expect(ended).not.toHaveBeenCalled();

  // alphaTab reports the end twice: that it finished, then that it stopped.
  alphaTabApi.made.playerFinished.trigger();
  expect(ended).toHaveBeenCalledExactlyOnceWith(true);
  expect(rangeNow()).toBeNull();
  playerState(alphaTab.synth.PlayerState.Paused, true);
  expect(ended).toHaveBeenCalledOnce();
});

test('the second report of an end does not end the bars asked for after the first', () => {
  playerIsReady();
  const first = vi.fn();
  const second = vi.fn();

  sheet.playBars({ from: 0, to: 0 }, first);
  playerState(alphaTab.synth.PlayerState.Playing);
  alphaTabApi.made.playerFinished.trigger();
  expect(first).toHaveBeenCalledExactlyOnceWith(true);

  // The next bars are asked for at once. The report left over from the first ones arrives after that.
  sheet.playBars({ from: 1, to: 2 }, second);
  playerState(alphaTab.synth.PlayerState.Paused, true);
  expect(second).not.toHaveBeenCalled();
  expect(rangeNow()).toEqual({ startTick: BAR, endTick: 3 * BAR });

  playerState(alphaTab.synth.PlayerState.Playing);
  playerState(alphaTab.synth.PlayerState.Paused, true);
  expect(second).toHaveBeenCalledExactlyOnceWith(true);
  expect(first).toHaveBeenCalledOnce();
});

test('a pause holds the bars that are played once, and Play carries on with them', () => {
  playerIsReady();
  const ended = vi.fn();
  sheet.playBars({ from: 1, to: 2 }, ended);
  playerState(alphaTab.synth.PlayerState.Playing);

  sheet.pause();
  playerState(alphaTab.synth.PlayerState.Paused);
  expect(ended).not.toHaveBeenCalled();
  expect(rangeNow()).toEqual({ startTick: BAR, endTick: 3 * BAR });

  sheet.play();
  playerState(alphaTab.synth.PlayerState.Playing);
  alphaTabApi.made.playerFinished.trigger();
  expect(ended).toHaveBeenCalledExactlyOnceWith(true);
});

test('a bar outside the bars played once goes to the first of them, and their end is still told once', () => {
  playerIsReady();
  const ended = vi.fn();
  const { made } = alphaTabApi;
  sheet.playBars({ from: 2, to: 3 }, ended);
  made.playerStateChanged.trigger({ state: 1, stopped: false });
  playerAt(2 * BAR, true);
  playerAt(3 * BAR + 100);
  made.playerStateChanged.trigger({ state: 0, stopped: false });

  sheet.seekBar(0);
  expect(made.sought.at(-1)).toBe(2 * BAR);
  sheet.seekBar(3);
  expect(made.sought.at(-1)).toBe(3 * BAR);
  sheet.seekBar(4);
  expect(made.sought.at(-1)).toBe(2 * BAR);
  sheet.seekBar(3);
  sheet.restart();
  expect(made.sought.at(-1)).toBe(2 * BAR);
  expect(ended).not.toHaveBeenCalled();

  sheet.play();
  made.playerStateChanged.trigger({ state: 1, stopped: false });
  made.playerFinished.trigger();
  made.playerStateChanged.trigger({ state: 0, stopped: true });
  expect(ended).toHaveBeenCalledExactlyOnceWith(true);
  // After them every bar can be gone to again.
  sheet.seekBar(0);
  expect(made.sought.at(-1)).toBe(0);
});

test('a pause at the very end of bars played once stays inside them', () => {
  playerIsReady();
  const { made } = alphaTabApi;
  sheet.playBars({ from: 1, to: 2 }, vi.fn());
  made.playerStateChanged.trigger({ state: 1, stopped: false });
  playerAt(BAR, true);
  playerAt(2 * BAR + 100);
  playerAt(3 * BAR);
  made.playerStateChanged.trigger({ state: 0, stopped: false });
  expect(made.sought.at(-1)).toBe(2 * BAR);
  expect(events.onPosition).not.toHaveBeenCalledWith(3, expect.anything(), expect.anything());
});

test('bars the tune does not have, or asked for before the sounds are ready, are not played', () => {
  const early = vi.fn();
  sheet.playBars({ from: 0, to: 1 }, early);
  expect(early).toHaveBeenCalledExactlyOnceWith(false);

  playerIsReady();
  const outside = vi.fn();
  sheet.playBars({ from: 3, to: 7 }, outside);
  sheet.playBars({ from: 2, to: 1 }, outside);
  expect(outside.mock.calls).toEqual([[false], [false]]);
  expect(alphaTabApi.made.play).not.toHaveBeenCalled();
});

test('bars given up are told so, the player is paused and nothing more is told at their end', () => {
  playerIsReady();
  const ended = vi.fn();
  sheet.playBars({ from: 1, to: 2 }, ended);
  playerState(alphaTab.synth.PlayerState.Playing);

  sheet.stopBars();
  expect(ended).toHaveBeenCalledExactlyOnceWith(false);
  expect(alphaTabApi.made.pause).toHaveBeenCalled();
  expect(rangeNow()).toBeNull();
  alphaTabApi.made.playerFinished.trigger();
  expect(ended).toHaveBeenCalledOnce();
});

test('the loop of the practice settings waits for bars played once, and comes back after them', () => {
  playerIsReady();
  sheet.setPractice(practice({ loop: { from: 3, to: 4 } }));
  expect(alphaTabApi.made.isLooping).toBe(true);
  const ended = vi.fn();

  sheet.playBars({ from: 0, to: 1 }, ended);
  expect(alphaTabApi.made.isLooping).toBe(false);
  expect(rangeNow()).toEqual({ startTick: 0, endTick: 2 * BAR });

  // A setting changed meanwhile does not take the player away from the bars.
  sheet.setPractice(practice({ loop: { from: 3, to: 4 }, speed: 80 }));
  expect(rangeNow()).toEqual({ startTick: 0, endTick: 2 * BAR });

  playerState(alphaTab.synth.PlayerState.Playing);
  alphaTabApi.made.playerFinished.trigger();
  expect(ended).toHaveBeenCalledExactlyOnceWith(true);
  expect(rangeNow()).toEqual({ startTick: 3 * BAR, endTick: 5 * BAR });
  expect(alphaTabApi.made.isLooping).toBe(true);
});
