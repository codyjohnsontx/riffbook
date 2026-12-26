// The only file that runs alphaTab. Nothing on the first page load imports
// it: the tab screen asks for it when a tab opens, so alphaTab, its music
// font and the SoundFont are downloaded then and not before.
//
// alphaTab draws a "alphaTab.net" credit above the first line of a longer
// score. Its authors ask that it stays visible, so nothing here hides, covers
// or crops it. See https://alphatab.net/docs/attribution.
import * as alphaTab from '@coderline/alphatab';
import musicFontUrl from '@coderline/alphatab/font/Bravura.woff2?url';
import soundFontUrl from '@coderline/alphatab/soundfont/sonivox.sf2?url';
import { notesUnderCursor } from './notes.ts';
import type { NoteMark, PlayedTimes, Score } from './notes.ts';
import { DEFAULT_PRACTICE, loopSpan } from './practice.ts';
import type { Loop, Practice } from './practice.ts';

/** How much earlier than written the player is given a change of tempo, in milliseconds. Too short to hear. */
export const TEMPO_AHEAD_MS = 5;

/** That time in ticks, at the tempo before the change, in beats a minute. */
function tempoAheadTicks(beatsPerMinute: number, quarterTicks: number) {
  return Math.ceil((TEMPO_AHEAD_MS * beatsPerMinute * quarterTicks) / 60000);
}

/**
 * Puts every change of tempo after the first a moment earlier in what the player is given to play.
 * alphaTab counts in at the tempo the player last took. Sent to the start of a bar, the player has
 * not yet taken what lies in the last one or two milliseconds before it, nor the change of tempo
 * that sits at the start itself, so it would count at the tempo of the bar before.
 */
export function moveTempoChangesAhead(file: alphaTab.midi.MidiFile) {
  for (const track of file.tracks) {
    const changes = track.events.filter((event) => event instanceof alphaTab.midi.TempoChangeEvent);
    for (let index = 1; index < changes.length; index++) {
      const [before, change] = [changes[index - 1], changes[index]];
      const ticks = tempoAheadTicks(before.beatsPerMinute, file.division);
      track.events.splice(track.events.indexOf(change), 1);
      // Never as early as the change before it.
      change.tick = Math.max(change.tick - ticks, Math.min(change.tick, before.tick + 1));
      track.addEvent(change);
    }
  }
}

/** The file could not be read as a tab. */
export class TabFileError extends Error {
  constructor() {
    super('The file could not be read as a tab');
    this.name = 'TabFileError';
  }
}

/**
 * Reads a tab file into alphaTab's model. `format` is the name the API gives
 * the content ("gp5", "musicxml", "alphatex" and so on), or null when it is
 * not known and alphaTab has to work it out from the bytes.
 */
export function readScore(bytes: Uint8Array, format: string | null): Score {
  const settings = new alphaTab.Settings();
  let score: Score;
  try {
    if (format === 'alphatex') {
      // Told directly: left to guess, alphaTab tries its binary readers first, and they give up on a short text.
      const importer = new alphaTab.importer.AlphaTexImporter();
      importer.initFromString(new TextDecoder().decode(bytes).replace(/^\uFEFF/, ''), settings);
      score = importer.readScore();
    } else {
      score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
    }
  } catch {
    throw new TabFileError();
  }
  if (score.tracks.length === 0 || score.masterBars.length === 0) {
    throw new TabFileError();
  }
  return score;
}

/** A first drawing that has not finished after this long counts as failed. */
export const DRAWING_GIVE_UP_AFTER_MS = 30_000;

export type Rect = { x: number; y: number; width: number; height: number };

/** What the sounds are doing: still on their way, ready to play, or failed to load. */
export type Sound =
  | { status: 'loading'; /** How much has arrived, 0 to 100, once the browser knows. */ percent: number | null }
  | { status: 'ready' }
  | { status: 'failed' };

/** What a sheet tells the screen. Each runs any number of times. */
export type SheetEvents = {
  /** A drawing is finished: the first one, and again after a resize or a change of track. */
  onDrawn: () => void;
  /** alphaTab could not draw the sheet. */
  onError: () => void;
  onSound: (sound: Sound) => void;
  onPlaying: (playing: boolean) => void;
  /**
   * Where the player is: the bar, counted from 0, and how many of alphaTab's ticks into it.
   * `jumped` says it was sent there. Otherwise it got there by playing, so sound came out.
   */
  onPosition: (bar: number, tick: number, jumped: boolean) => void;
  /** When each beat is played, once the player has worked it out. */
  onTimes: (times: PlayedTimes) => void;
  /** Play was pressed, but the browser gives no sound until the page has been clicked or a key pressed. */
  onHeld: () => void;
  /** The tab's own tempo where the player is, in beats a minute, each time it changes. The speed chosen is not in it. */
  onTempo: (bpm: number) => void;
  /** A beat of the count-in before playing starts, counted from 1, then null once the count is over. */
  onCountIn: (beat: number | null) => void;
  /**
   * The notes of the shown track under the cursor, from the highest string down. It is called inside
   * the call in which alphaTab places its cursor, each time the cursor goes to a beat, playing or not.
   * A change of track gives no notes until the cursor is placed on the new track.
   */
  onCursor: (notes: NoteMark[]) => void;
};

/** How long the browser gets to start the sound after Play before the screen says it is held back. */
export const HELD_AFTER_MS = 600;

/** How long the player gets to start moving after Play before the sounds count as not loaded. */
export const STALLED_AFTER_MS = 5000;

/** How long positions from before a jump are dropped while the player has not reported the jump. */
export const JUMP_WAIT_MS = 1000;

/** alphaTab's ticks in a quarter note. */
const QUARTER_TICKS = 960;

/** How far past a beat a reported tick can be while the player is on that beat: alphaTab rounds up, and takes a beat up to 1 ms ago as the next one. */
const TICK_SLACK = 3;

/** The colours and letter sizes of the sheet, read from the look by whoever draws it. */
export type SheetLook = {
  font: string;
  textSize: number;
  fretSize: number;
  notation: string;
  quiet: string;
  staff: string;
  /** One colour for each string, from the highest. */
  strings: string[];
};

/** A sheet alphaTab is drawing into an element, and the player that goes with it. */
export type Sheet = {
  showTrack(trackIndex: number): void;
  /** Starts playing from where the player is. Does nothing until the sounds are ready. */
  play(): void;
  pause(): void;
  /**
   * Moves the player to the start of a bar. If it is playing, it plays on from there.
   * A bar that is played more than once is gone to at the nearest time it is played, forward for a later bar and back for an earlier one.
   * A bar outside the loop is not gone to. While `playBars` has bars in hand, a bar outside them goes to the first of them. During a count-in the player goes there once the count is over.
   */
  seekBar(barIndex: number): void;
  /** Moves the player to the start of the tune, or of the loop when there is one. */
  restart(): void;
  /**
   * Plays the tab the way the practice settings say, from now on. A new loop sends the player to its first bar.
   * With a loop, the bars outside it cannot be gone to. A speed, loop or metronome changed during a count-in is used once the count is over.
   */
  setPractice(practice: Practice): void;
  /** Fetches the sounds, and the code that plays them, again after they failed to load. The player stays at its bar. */
  loadSound(): void;
  /**
   * Plays a range of bars once, from its first bar, and then tells `ended`: true when the bars were heard
   * to their end, false when they could not be played or were given up. Both ends are counted from 0 and
   * are part of the range. A pause holds the bars and `play` carries on with them. While they play, the
   * loop of the practice settings waits.
   */
  playBars(range: Loop, ended: (heard: boolean) => void): void;
  /** Gives up the bars `playBars` is playing and pauses the player. Their `ended` is told false. */
  stopBars(): void;
  /**
   * Where a bar was drawn, measured from the top left of the element. Null until it has been drawn.
   * Bars of rest that alphaTab draws as one all give the place of that one.
   */
  barRect(barIndex: number): Rect | null;
  /** The bar drawn at a point of the element, if any. */
  barAt(x: number, y: number): number | null;
  destroy(): void;
};

function colour(value: string) {
  return alphaTab.model.Color.fromJson(value)!;
}

// Fret numbers on the tab staff take the colour of their string, as they do in the notes display.
function colourFretNumbers(score: Score, strings: string[]) {
  if (strings.length === 0) {
    return;
  }
  const colours = strings.map(colour);
  for (const track of score.tracks) {
    for (const staff of track.staves) {
      const stringCount = staff.tuning.length;
      for (const bar of staff.bars) {
        for (const voice of bar.voices) {
          for (const beat of voice.beats) {
            for (const note of beat.notes) {
              // A note that is on no string (a piano's, say) has no string number at all.
              if (!(note.string >= 1 && note.string <= stringCount)) {
                continue;
              }
              note.style ??= new alphaTab.model.NoteStyle();
              note.style.colors.set(
                alphaTab.model.NoteSubElement.GuitarTabFretNumber,
                colours[(stringCount - note.string) % colours.length],
              );
            }
          }
        }
      }
    }
  }
}

function contains(bounds: { x: number; y: number; w: number; h: number }, x: number, y: number) {
  return x >= bounds.x && x <= bounds.x + bounds.w && y >= bounds.y && y <= bounds.y + bounds.h;
}

export function prefersReducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Starts alphaTab drawing one track of a score into `host`, and gets its
 * player ready to play the whole score. The sounds are fetched straight away.
 * A first drawing that takes too long is reported through `onError`.
 */
export function createSheet(
  host: HTMLElement,
  score: Score,
  trackIndex: number,
  look: SheetLook,
  events: SheetEvents,
): Sheet {
  colourFretNumbers(score, look.strings);

  const settings = new alphaTab.Settings();
  settings.core.smuflFontSources = new Map([[alphaTab.FontFileFormat.Woff2, musicFontUrl]]);
  // The window shows the title, so the sheet does not repeat it.
  for (const element of [
    alphaTab.NotationElement.ScoreTitle,
    alphaTab.NotationElement.ScoreSubTitle,
    alphaTab.NotationElement.ScoreArtist,
    alphaTab.NotationElement.ScoreAlbum,
  ]) {
    settings.notation.elements.set(element, false);
  }

  // The look's lettering is wide, so notes get a little more room than alphaTab gives by default.
  settings.display.stretchForce = 1.1;

  const resources = settings.display.resources;
  resources.mainGlyphColor = colour(look.notation);
  resources.secondaryGlyphColor = colour(look.quiet);
  resources.scoreInfoColor = colour(look.notation);
  resources.barSeparatorColor = colour(look.notation);
  resources.barNumberColor = colour(look.quiet);
  resources.staffLineColor = colour(look.staff);
  // No lettering under the look's smallest size. alphaTab's own defaults go down to 11 pixels.
  for (const [element, font] of resources.elementFonts) {
    resources.elementFonts.set(
      element,
      new alphaTab.model.Font(look.font, Math.max(font.size, look.textSize), font.style, font.weight),
    );
  }
  resources.tablatureFont = new alphaTab.model.Font(look.font, look.fretSize);
  resources.graceFont = new alphaTab.model.Font(look.font, look.textSize);
  resources.numberedNotationFont = new alphaTab.model.Font(look.font, look.textSize);

  // alphaTab's own cursor shows the beat being played (styled in player.css).
  // Its click-to-seek and its scrolling stay off: the screen chooses a bar on a
  // click and keeps the chosen bar in view itself, playing or not.
  settings.player.playerMode = alphaTab.PlayerMode.EnabledSynthesizer;
  settings.player.soundFont = soundFontUrl;
  settings.player.enableCursor = true;
  settings.player.enableAnimatedBeatCursor = !prefersReducedMotion();
  settings.player.enableElementHighlighting = false;
  settings.player.enableUserInteraction = false;
  settings.player.scrollMode = alphaTab.ScrollMode.Off;

  const api = new alphaTab.AlphaTabApi(host, settings);
  // alphaTab draws in a worker file and says nothing when that file does not load, so the wait for the first drawing has an end.
  const givingUp = setTimeout(events.onError, DRAWING_GIVE_UP_AFTER_MS);
  const answered = () => clearTimeout(givingUp);
  api.postRenderFinished.on(answered);
  api.renderer.error.on(answered);
  api.postRenderFinished.on(events.onDrawn);
  api.renderer.error.on(events.onError);
  // What alphaTab makes of the tab for the player passes through here before the player gets it.
  api.midiLoad.on(moveTempoChangesAhead);

  // alphaTab asks this to place its cursor each time the cursor goes to another beat, while playing and
  // when the player is sent somewhere. The cursor is placed as alphaTab's own handler places it, and in
  // the same call the screen is told the notes under it. So whatever lights those notes changes in the
  // frame the cursor does, with nothing drawn in between.
  const glides = settings.player.enableAnimatedBeatCursor;
  const placing = glides ? new alphaTab.ToNextBeatAnimatingCursorHandler() : new alphaTab.NonAnimatingCursorHandler();
  let beatCursor: alphaTab.platform.IContainer | null = null;
  let shownTrack = trackIndex;
  api.customCursorHandler = {
    onAttach(cursors) {
      beatCursor = cursors.beatCursor;
      placing.onAttach(cursors);
    },
    onDetach(cursors) {
      beatCursor = null;
      placing.onDetach(cursors);
    },
    // The first thing alphaTab asks for when the cursor goes to a beat.
    placeBarCursor(barCursor, beatBounds) {
      placing.placeBarCursor(barCursor, beatBounds);
      // A cursor that glides is arriving at the beat now. One that does not is moved by alphaTab a
      // frame after this while playing, so it is moved here, where the notes are told.
      if (!glides && beatCursor) {
        placing.placeBeatCursor(beatCursor, beatBounds, beatBounds.onNotesX);
      }
      if (beatBounds.beat.voice.bar.staff.track.index === shownTrack) {
        events.onCursor(notesUnderCursor(beatBounds.beat, api.tickCache));
      }
    },
    placeBeatCursor: (cursor, beatBounds, startBeatX) => placing.placeBeatCursor(cursor, beatBounds, startBeatX),
    transitionBeatCursor: (cursor, beatBounds, startBeatX, nextBeatX, duration, cursorMode) =>
      placing.transitionBeatCursor(cursor, beatBounds, startBeatX, nextBeatX, duration, cursorMode),
  };

  /** A bar chosen while the player could not be sent anywhere, to go to once it can. */
  let waitingBar: number | null = null;
  /**
   * The tick at which the bar the player was last sent to starts, until it reports being there,
   * and when to stop waiting for that. Older positions still on their way are dropped.
   */
  let sought: { start: number; until: number } | null = null;
  /** The bar the player is at or was last sent to, and which time of playing it. */
  let current: alphaTab.midi.MasterBarTickLookup | null = null;
  let heldTimer: ReturnType<typeof setTimeout> | undefined;
  let stalledTimer: ReturnType<typeof setTimeout> | undefined;
  /** The player never moved after Play. Until the sounds are fetched again it counts as failed, whatever it loads. */
  let stalled = false;

  function stopWaitingForSound() {
    clearTimeout(heldTimer);
    clearTimeout(stalledTimer);
  }

  /** How the screen last asked for the tab to be played, and the speed, the metronome, the loop and the mutes and solos the player has been given. */
  let practice = DEFAULT_PRACTICE;
  let speed = DEFAULT_PRACTICE.speed;
  let metronome = DEFAULT_PRACTICE.metronome;
  let loop: { key: string; first: alphaTab.midi.MasterBarTickLookup; end: number } | null = null;
  let mix = '/';
  let tempo: number | null = null;
  /** The count-in before playing is on its way, and how many of its beats were heard. Null while there is none. */
  let counted: number | null = null;
  /** The beats of the count-in still to be shown. */
  let countTimers: ReturnType<typeof setTimeout>[] = [];

  /** The bars `playBars` is playing once: where they start and end, whether the player has started on them, and who to tell at their end. */
  let once: {
    first: alphaTab.midi.MasterBarTickLookup;
    end: number;
    started: boolean;
    ended: (heard: boolean) => void;
  } | null = null;

  // During its count-in alphaTab loses its place when it is sent somewhere, and setting a speed or a loop sends it too.
  function canBeSent() {
    return api.isReadyForPlayback && counted === null;
  }

  // With repeats a bar is played more than once, so the bar is looked up by the tick being played.
  // A tune that opens with a grace note starts a little before tick 0, and that is still its first bar.
  function barAtTick(tick: number) {
    const bars = api.tickCache?.masterBars;
    return bars?.findLast((bar) => bar.start <= tick) ?? bars?.[0] ?? null;
  }

  /** The start of the tune is where its opening grace note is, if it has one. Every other bar starts at 0. */
  function lowestOffset(bar: alphaTab.midi.MasterBarTickLookup) {
    return bar === api.tickCache?.masterBars[0] ? -api.midiTickShift : 0;
  }

  function sendTo(bar: alphaTab.midi.MasterBarTickLookup, offset: number) {
    current = bar;
    sought = { start: bar.start, until: Date.now() + JUMP_WAIT_MS };
    api.tickPosition = bar.start + offset;
  }

  function seekBar(barIndex: number) {
    const cache = api.tickCache;
    if (!score.masterBars[barIndex]) {
      return;
    }
    if (!cache || !canBeSent()) {
      waitingBar = barIndex;
      return;
    }
    waitingBar = null;
    const from = current?.start ?? 0;
    const range = once ?? loop;
    const times = cache.masterBars.filter(
      (bar) => bar.masterBar.index === barIndex && (!range || (bar.start >= range.first.start && bar.start < range.end)),
    );
    const before = times.findLast((bar) => bar.start <= from);
    const after = times.find((bar) => bar.start > from);
    const nearest = barIndex > (current?.masterBar.index ?? 0) ? (after ?? before) : (before ?? after);
    const target = nearest ?? once?.first;
    if (target) {
      sendTo(target, lowestOffset(target));
    }
  }

  function restart() {
    current = null;
    seekBar(practice.loop?.from ?? 0);
  }

  const loopKey = (range: Practice['loop']) => (range ? `${range.from}-${range.to}` : '');

  function dropLoop() {
    loop = null;
    api.isLooping = false;
    api.playbackRange = null;
  }

  // alphaTab plays a range of ticks over and over. Giving it a range also sends the player to its start.
  function applyLoop() {
    const cache = api.tickCache;
    // Bars that are being played once have the player's range until they end.
    if (!cache || !canBeSent() || once || loopKey(practice.loop) === (loop?.key ?? '')) {
      return;
    }
    const span = practice.loop && loopSpan(cache.masterBars, practice.loop);
    if (!span) {
      dropLoop();
      return;
    }
    loop = { key: loopKey(practice.loop), first: span.first, end: span.last.end };
    current = span.first;
    sought = { start: span.first.start, until: Date.now() + JUMP_WAIT_MS };
    const range = new alphaTab.synth.PlaybackRange();
    range.startTick = span.first.start + lowestOffset(span.first);
    range.endTick = span.last.end;
    api.isLooping = true;
    api.playbackRange = range;
  }

  // Only a new speed is passed on: alphaTab moves the player to set one, even the one it has.
  function applySpeed() {
    if (counted === null && practice.speed !== speed) {
      speed = practice.speed;
      api.playbackSpeed = speed / 100;
    }
  }

  // The count-in is heard on the metronome's channel, so a new volume would change the rest of the count.
  function applyMetronome() {
    if (counted === null && practice.metronome !== metronome) {
      metronome = practice.metronome;
      api.metronomeVolume = metronome ? 1 : 0;
    }
  }

  /** Gives the player what it could not be given earlier. */
  function catchUp() {
    applySpeed();
    applyMetronome();
    applyLoop();
    if (waitingBar !== null) {
      seekBar(waitingBar);
    }
  }

  // The player forgets mutes and solos it is given before it is ready, so they wait for it.
  function applyMix() {
    const next = `${practice.muted.join()}/${practice.soloed.join()}`;
    if (!api.isReadyForPlayback || next === mix) {
      return;
    }
    mix = next;
    const muted = score.tracks.filter((track) => practice.muted.includes(track.index));
    const soloed = score.tracks.filter((track) => practice.soloed.includes(track.index));
    api.changeTrackMute(score.tracks, false);
    api.changeTrackSolo(score.tracks, false);
    api.changeTrackMute(muted, true);
    api.changeTrackSolo(soloed, true);
  }

  function setPractice(next: Practice) {
    const was = practice;
    practice = next;
    if (next.countIn !== was.countIn) {
      api.countInVolume = next.countIn ? 1 : 0;
    }
    if (next.loop && loopKey(next.loop) !== loopKey(was.loop) && !canBeSent()) {
      waitingBar = next.loop.from;
    }
    applyMix();
    applySpeed();
    applyMetronome();
    applyLoop();
  }

  // alphaTab counts one whole bar, then the beats of the bar the player is in up to where it is.
  function countInBeats(tick: number) {
    const bars = api.tickCache?.masterBars ?? [];
    // Before tick 0 is the grace note the first bar opens with.
    const at = Math.max(0, bars.findLastIndex((bar) => bar.start <= tick));
    if (!bars[at]) {
      return { inBar: 4, all: 4 };
    }
    const { masterBar, start, end } = bars[at];
    const beat = (4 * QUARTER_TICKS) / masterBar.timeSignatureDenominator;
    const fullBar = masterBar.timeSignatureNumerator * beat;
    // A pickup bar is the end of a whole bar.
    const missing = masterBar.isAnacrusis ? Math.max(0, fullBar - (end - start)) : 0;
    const before = Math.max(0, Math.ceil((tick - start + missing - TICK_SLACK) / beat));
    // Past the last beat of the bar, the beat that comes next is the first of the bar after it.
    if (before * beat - missing >= end - start) {
      const inBar = (bars[at + 1]?.masterBar ?? masterBar).timeSignatureNumerator;
      return { inBar, all: inBar };
    }
    const inBar = masterBar.timeSignatureNumerator;
    return { inBar, all: inBar + (before % inBar) };
  }

  // alphaTab reports the first click of the count-in on time, but the later ones as if the speed were
  // 100%. So the beats after the first are timed here, at the speed the clicks are heard at.
  function startCount(first: alphaTab.midi.AlphaTabMetronomeEvent) {
    const beats = countInBeats(api.tickPosition);
    const beatMs = first.metronomeDurationInMilliseconds / (speed / 100);
    const show = (index: number) => {
      counted = index + 1;
      events.onCountIn((index % beats.inBar) + 1);
    };
    show(0);
    for (let index = 1; index < beats.all; index++) {
      countTimers.push(setTimeout(() => show(index), index * beatMs));
    }
  }

  function endCountIn() {
    countTimers.forEach(clearTimeout);
    countTimers = [];
    counted = null;
    events.onCountIn(null);
  }

  // On a pause alphaTab goes back to the start of the beat, but always to the first time the beat is
  // played. This keeps the beat and puts the player back in the repeat it was in. A pause during the
  // count-in leaves alphaTab in it, which only loading the notes again ends. That also drops the loop.
  function settleAfterPause() {
    const bar = current;
    const offset = bar && api.tickCache ? api.tickPosition - api.tickCache.getMasterBarStart(bar.masterBar) : 0;
    const lowest = bar ? lowestOffset(bar) : 0;
    const inBar = bar !== null && sought === null && offset >= lowest && offset < bar.end - bar.start;
    const chosen = waitingBar !== null;
    if (counted !== null) {
      endCountIn();
      dropLoop();
      api.loadMidiForScore();
      catchUp();
    }
    if (bar && !chosen) {
      sendTo(bar, inBar ? offset : lowest);
    }
  }

  // The bars played once are over, or given up. The player gets back the loop of the practice settings.
  function endOnce(heard: boolean) {
    const run = once;
    if (!run) {
      return;
    }
    once = null;
    api.playbackRange = null;
    applyLoop();
    run.ended(heard);
  }

  // alphaTab reports the end of what it played twice: that it finished, then that it stopped. The first
  // report ends the bars. The second finds none, or finds bars asked for since, which the player has not
  // started on, and those are left alone.
  function onceReachedEnd() {
    if (once?.started) {
      endOnce(true);
    }
  }

  // The context alphaTab plays through. It is not part of alphaTab's public types, so it may be missing.
  function audioContext() {
    try {
      const output = api.player?.output as { context?: AudioContext | null } | undefined;
      return output?.context ?? null;
    } catch {
      return null;
    }
  }

  api.soundFontLoad.on((progress) => {
    events.onSound({
      status: 'loading',
      percent: progress.total > 0 ? Math.min(100, Math.floor((progress.loaded / progress.total) * 100)) : null,
    });
  });
  api.player?.soundFontLoadFailed.on(() => events.onSound({ status: 'failed' }));
  api.player?.midiLoadFailed.on(() => events.onSound({ status: 'failed' }));
  api.playerReady.on(() => {
    if (!stalled) {
      events.onSound({ status: 'ready' });
    }
    if (api.tickCache) {
      events.onTimes(api.tickCache);
    }
    applyMix();
    catchUp();
  });
  api.playerStateChanged.on((change) => {
    const playing = change.state === alphaTab.synth.PlayerState.Playing;
    if (!playing) {
      stopWaitingForSound();
      if (!change.stopped) {
        settleAfterPause();
      }
    }
    events.onPlaying(playing);
    if (playing && once) {
      once.started = true;
    } else if (change.stopped) {
      onceReachedEnd();
    }
  });
  api.playerFinished.on(onceReachedEnd);
  // The first click reported after Play, before the player moves, starts the count shown on the screen.
  api.midiEventsPlayedFilter = [alphaTab.midi.MidiEventType.AlphaTabMetronome];
  api.midiEventsPlayed.on((played) => {
    // A click that was heard says the sound works. During a count-in the player does not move.
    clearTimeout(stalledTimer);
    const first = played.events.find((event) => event instanceof alphaTab.midi.AlphaTabMetronomeEvent);
    if (counted === 0 && first) {
      startCount(first);
    }
  });
  api.playerPositionChanged.on((position) => {
    if (!position.isSeek) {
      clearTimeout(stalledTimer);
    }
    // The player stands still during the count-in. Once it moves, or is put where it was after a count, the count is over.
    if (counted !== null && (!position.isSeek || counted > 0)) {
      endCountIn();
      catchUp();
    }
    // alphaTab reports the end of a loop or of bars played once, where the bar after them starts, before it goes back to their start.
    const range = once ?? loop;
    if (waitingBar !== null || (range && position.currentTick >= range.end)) {
      return;
    }
    const bar = barAtTick(position.currentTick);
    if (!bar) {
      return;
    }
    if (sought !== null) {
      const arrived = position.isSeek && bar.start === sought.start;
      if (!arrived && Date.now() < sought.until) {
        return;
      }
      sought = null;
    }
    current = bar;
    events.onPosition(bar.masterBar.index, position.currentTick - bar.start, position.isSeek);
    // The tempo of the bar after a loop reaches the player a moment before the loop's end (see
    // moveTempoChangesAhead), and the loop never gets to that bar.
    const leavingLoop = loop !== null && tempo !== null && position.currentTick >= loop.end - tempoAheadTicks(tempo, QUARTER_TICKS);
    if (position.originalTempo > 0 && position.originalTempo !== tempo && !leavingLoop) {
      tempo = position.originalTempo;
      events.onTempo(tempo);
    }
  });

  function play() {
    if (!api.isReadyForPlayback) {
      return;
    }
    api.play();
    counted = practice.countIn ? 0 : null;
    // alphaTab counts itself as playing at once. A browser that has not been clicked yet keeps the
    // sound back all the same, and then nothing moves. It gets a moment, then the screen is told.
    const context = audioContext();
    stopWaitingForSound();
    if (context && context.state !== 'running') {
      heldTimer = setTimeout(() => {
        if (context.state !== 'running') {
          stopWaitingForSound();
          api.pause();
          events.onHeld();
        }
      }, HELD_AFTER_MS);
    }
    // alphaTab fetches the code that makes the sound at the first Play. When that fails it says
    // nothing and still counts itself as playing, so a player that never moves is taken for it.
    stalledTimer = setTimeout(() => {
      stalled = true;
      api.pause();
      events.onSound({ status: 'failed' });
    }, STALLED_AFTER_MS);
  }

  api.renderScore(score, [trackIndex]);

  const masterBars = () => api.renderer.boundsLookup?.staffSystems.flatMap((system) => system.bars) ?? [];

  return {
    showTrack(index) {
      shownTrack = index;
      events.onCursor([]);
      api.renderTracks([score.tracks[index]]);
    },
    play,
    pause() {
      api.pause();
    },
    seekBar,
    restart,
    setPractice,
    playBars(range, ended) {
      endOnce(false);
      const cache = api.tickCache;
      const inTune = range.from >= 0 && range.from <= range.to && range.to < score.masterBars.length;
      const span = cache && inTune && canBeSent() ? loopSpan(cache.masterBars, range) : null;
      if (!span) {
        ended(false);
        return;
      }
      dropLoop();
      waitingBar = null;
      once = { first: span.first, end: span.last.end, started: false, ended };
      current = span.first;
      sought = { start: span.first.start, until: Date.now() + JUMP_WAIT_MS };
      const bars = new alphaTab.synth.PlaybackRange();
      bars.startTick = span.first.start + lowestOffset(span.first);
      bars.endTick = span.last.end;
      api.playbackRange = bars;
      play();
    },
    stopBars() {
      if (once) {
        api.pause();
        endOnce(false);
      }
    },
    loadSound() {
      events.onSound({ status: 'loading', percent: null });
      // A browser remembers for each audio context that the code for the sound did not load, and does not
      // ask for it again. Off and on again, alphaTab makes a new player with a new context, and that
      // fetches the sounds itself. The sheet stays drawn. The new player starts at bar 1, so it is sent back.
      // It is given the loop, the mutes and the solos again once it is ready. alphaTab hands on the rest.
      stalled = false;
      dropLoop();
      mix = '/';
      waitingBar ??= current?.masterBar.index ?? 0;
      settings.player.playerMode = alphaTab.PlayerMode.Disabled;
      api.updateSettings();
      settings.player.playerMode = alphaTab.PlayerMode.EnabledSynthesizer;
      api.updateSettings();
    },
    barRect(barIndex) {
      const bounds = masterBars().findLast((bar) => bar.index <= barIndex)?.visualBounds;
      return bounds ? { x: bounds.x, y: bounds.y, width: bounds.w, height: bounds.h } : null;
    },
    barAt(x, y) {
      return masterBars().find((bar) => contains(bar.realBounds, x, y))?.index ?? null;
    },
    destroy() {
      once = null;
      stopWaitingForSound();
      countTimers.forEach(clearTimeout);
      answered();
      api.destroy();
    },
  };
}
