// The practice settings of one tab: how fast it plays, which bars are looped,
// the metronome and count-in, which tracks are muted or soloed, and whether
// the fretboard display is shown. Nothing here uses alphaTab or React, so it
// is tested on its own.

/** The slowest and fastest speed, in percent of the tab's own tempo, and how far one step of the knob goes. */
export const SPEED_MIN = 25;
export const SPEED_MAX = 150;
export const SPEED_STEP = 5;

/** A range of bars played over and over. Both ends are counted from 0 and are part of the range. */
export type Loop = { from: number; to: number };

export type Practice = {
  /** Percent of the tab's own tempo, SPEED_MIN to SPEED_MAX. */
  speed: number;
  loop: Loop | null;
  metronome: boolean;
  countIn: boolean;
  /** The tracks that are muted and soloed, by their place in the file, lowest first. */
  muted: number[];
  soloed: number[];
  /** Whether the fretboard display is shown. */
  fretboard: boolean;
};

export const DEFAULT_PRACTICE: Practice = {
  speed: 100,
  loop: null,
  metronome: false,
  countIn: false,
  muted: [],
  soloed: [],
  fretboard: false,
};

/** The speed moved by `by` percent, kept between the slowest and the fastest. */
export function nudgeSpeed(speed: number, by: number) {
  return Math.min(SPEED_MAX, Math.max(SPEED_MIN, speed + by));
}

/** The tempo that is heard: the tab's tempo at the speed chosen, as a whole number. */
export function heardTempo(tempo: number, speed: number) {
  return Math.round((tempo * speed) / 100);
}

/** The loop between two bars, whichever of them was chosen first. */
export function loopBetween(one: number, other: number): Loop {
  return { from: Math.min(one, other), to: Math.max(one, other) };
}

/** The bar nearest to `bar` that the loop has, or `bar` itself when there is no loop. */
export function keepInLoop(bar: number, loop: Loop | null) {
  return loop ? Math.min(loop.to, Math.max(loop.from, bar)) : bar;
}

/** The tracks with one of them switched: taken out if it was among them, added if it was not. */
export function switched(tracks: number[], track: number) {
  return tracks.includes(track) ? tracks.filter((each) => each !== track) : [...tracks, track].sort((a, b) => a - b);
}

function isWhole(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function fitTracks(stored: unknown, trackCount: number) {
  if (!Array.isArray(stored)) {
    return [];
  }
  const tracks = stored.filter((track): track is number => isWhole(track) && track >= 0 && track < trackCount);
  return [...new Set(tracks)].sort((a, b) => a - b);
}

/**
 * What was kept for a tab, made to fit the tab as it is now. Anything that
 * does not fit goes back to how a tab starts out: a speed outside the range,
 * a loop that reaches past the last bar, a mute or solo of a track the tab
 * does not have, or something that is not a setting at all.
 */
export function fitPractice(stored: unknown, trackCount: number, barCount: number): Practice {
  if (typeof stored !== 'object' || stored === null) {
    return DEFAULT_PRACTICE;
  }
  const kept = stored as { [name in keyof Practice]?: unknown };
  const speed = kept.speed;
  const loop = kept.loop as { from?: unknown; to?: unknown } | null | undefined;
  const loopFits =
    typeof loop === 'object' &&
    loop !== null &&
    isWhole(loop.from) &&
    isWhole(loop.to) &&
    loop.from >= 0 &&
    loop.from <= loop.to &&
    loop.to < barCount;
  return {
    speed:
      typeof speed === 'number' && speed >= SPEED_MIN && speed <= SPEED_MAX ? Math.round(speed) : DEFAULT_PRACTICE.speed,
    loop: loopFits ? { from: loop.from as number, to: loop.to as number } : null,
    metronome: kept.metronome === true,
    countIn: kept.countIn === true,
    muted: fitTracks(kept.muted, trackCount),
    soloed: fitTracks(kept.soloed, trackCount),
    fretboard: typeof kept.fretboard === 'boolean' ? kept.fretboard : DEFAULT_PRACTICE.fretboard,
  };
}

/** One playing of a bar, as alphaTab lists them in the order they are played. `start` and `end` are in its ticks. */
export type PlayedBar = { start: number; end: number; masterBar: { index: number } };

/**
 * Where a loop starts and ends in what is played. With repeats a bar is
 * played more than once, so the loop is a stretch of playing that never
 * leaves its bars: the first such stretch that has the loop's first bar and,
 * after it, its last bar. It runs from the first playing of the first bar to
 * the last playing of the last bar, so a repeat inside the loop is played
 * with its repeats.
 *
 * If the bars are never played that way (a loop from the middle of one
 * ending into another, say), the loop runs from the first playing of its
 * first bar to the next playing of its last bar. Null when its first bar is
 * never played.
 */
export function loopSpan<Bar extends PlayedBar>(played: Bar[], loop: Loop): { first: Bar; last: Bar } | null {
  const inside = (bar: Bar) => bar.masterBar.index >= loop.from && bar.masterBar.index <= loop.to;
  let at = 0;
  while (at < played.length) {
    if (!inside(played[at])) {
      at += 1;
      continue;
    }
    let end = at;
    while (end + 1 < played.length && inside(played[end + 1])) {
      end += 1;
    }
    const stretch = played.slice(at, end + 1);
    const first = stretch.findIndex((bar) => bar.masterBar.index === loop.from);
    const last = stretch.findLastIndex((bar) => bar.masterBar.index === loop.to);
    if (first >= 0 && last >= first) {
      return { first: stretch[first], last: stretch[last] };
    }
    at = end + 1;
  }

  const first = played.findIndex((bar) => bar.masterBar.index === loop.from);
  if (first < 0) {
    return null;
  }
  const last = played.findIndex((bar, i) => i >= first && bar.masterBar.index === loop.to);
  return { first: played[first], last: played[last < 0 ? first : last] };
}
