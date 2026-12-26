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
import type { PlayedTimes, Score } from './notes.ts';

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
};

/** How long the browser gets to start the sound after Play before the screen says it is held back. */
export const HELD_AFTER_MS = 600;

/** How long the player gets to start moving after Play before the sounds count as not loaded. */
export const STALLED_AFTER_MS = 5000;

/** How long positions from before a jump are dropped while the player has not reported the jump. */
export const JUMP_WAIT_MS = 1000;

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
   */
  seekBar(barIndex: number): void;
  /** Moves the player to the start of the tune. */
  restart(): void;
  /** Fetches the sounds, and the code that plays them, again after they failed to load. The player stays at its bar. */
  loadSound(): void;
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

  /** A bar chosen before the player was ready, to go to once it is. */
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

  function stopWaitingForSound() {
    clearTimeout(heldTimer);
    clearTimeout(stalledTimer);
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
    if (!cache || !api.isReadyForPlayback) {
      waitingBar = barIndex;
      return;
    }
    waitingBar = null;
    const from = current?.start ?? 0;
    const times = cache.masterBars.filter((bar) => bar.masterBar.index === barIndex);
    const before = times.findLast((bar) => bar.start <= from);
    const after = times.find((bar) => bar.start > from);
    const target = barIndex > (current?.masterBar.index ?? 0) ? (after ?? before) : (before ?? after);
    if (target) {
      sendTo(target, lowestOffset(target));
    }
  }

  function restart() {
    current = null;
    seekBar(0);
  }

  // On a pause alphaTab goes back to the start of the beat, but always to the first time the beat is
  // played. This keeps the beat and puts the player back in the repeat it was in.
  function stayInRepeat() {
    if (!current || !api.tickCache) {
      return;
    }
    const offset = api.tickPosition - api.tickCache.getMasterBarStart(current.masterBar);
    const lowest = lowestOffset(current);
    const inBar = sought === null && offset >= lowest && offset < current.end - current.start;
    sendTo(current, inBar ? offset : lowest);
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
    events.onSound({ status: 'ready' });
    if (api.tickCache) {
      events.onTimes(api.tickCache);
    }
    if (waitingBar !== null) {
      seekBar(waitingBar);
    }
  });
  api.playerStateChanged.on((change) => {
    if (change.state !== alphaTab.synth.PlayerState.Playing) {
      stopWaitingForSound();
      if (!change.stopped) {
        stayInRepeat();
      }
    }
    events.onPlaying(change.state === alphaTab.synth.PlayerState.Playing);
  });
  api.playerPositionChanged.on((position) => {
    if (!position.isSeek) {
      clearTimeout(stalledTimer);
    }
    if (waitingBar !== null) {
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
  });

  api.renderScore(score, [trackIndex]);

  const masterBars = () => api.renderer.boundsLookup?.staffSystems.flatMap((system) => system.bars) ?? [];

  return {
    showTrack(index) {
      api.renderTracks([score.tracks[index]]);
    },
    play() {
      if (!api.isReadyForPlayback) {
        return;
      }
      api.play();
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
        api.pause();
        events.onSound({ status: 'failed' });
      }, STALLED_AFTER_MS);
    },
    pause() {
      api.pause();
    },
    seekBar,
    restart,
    loadSound() {
      events.onSound({ status: 'loading', percent: null });
      // A browser remembers for each audio context that the code for the sound did not load, and does not
      // ask for it again. Off and on again, alphaTab makes a new player with a new context, and that
      // fetches the sounds itself. The sheet stays drawn. The new player starts at bar 1, so it is sent back.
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
      stopWaitingForSound();
      answered();
      api.destroy();
    },
  };
}
