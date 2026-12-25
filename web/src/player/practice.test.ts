import { expect, test } from 'vitest';
import {
  DEFAULT_PRACTICE,
  fitPractice,
  heardTempo,
  keepInLoop,
  loopBetween,
  loopSpan,
  nudgeSpeed,
  switched,
} from './practice.ts';
import type { PlayedBar } from './practice.ts';

test('the speed keys move by ten percent and stop at 25 and 150', () => {
  expect(nudgeSpeed(100, -10)).toBe(90);
  expect(nudgeSpeed(100, 10)).toBe(110);
  expect(nudgeSpeed(30, -10)).toBe(25);
  expect(nudgeSpeed(25, -10)).toBe(25);
  expect(nudgeSpeed(145, 10)).toBe(150);
  expect(nudgeSpeed(150, 10)).toBe(150);
});

test('the tempo heard is the tempo of the tab at the speed chosen, as a whole number', () => {
  expect(heardTempo(96, 100)).toBe(96);
  expect(heardTempo(96, 50)).toBe(48);
  expect(heardTempo(96, 150)).toBe(144);
  expect(heardTempo(110, 75)).toBe(83);
  // After a change of tempo in the tab the same speed gives another number.
  expect(heardTempo(132, 75)).toBe(99);
});

test('a loop chosen backwards is the same loop', () => {
  expect(loopBetween(2, 5)).toEqual({ from: 2, to: 5 });
  expect(loopBetween(5, 2)).toEqual({ from: 2, to: 5 });
  expect(loopBetween(3, 3)).toEqual({ from: 3, to: 3 });
});

test('a bar outside the loop is replaced by the nearest end of the loop', () => {
  const loop = { from: 2, to: 5 };
  expect(keepInLoop(0, loop)).toBe(2);
  expect(keepInLoop(3, loop)).toBe(3);
  expect(keepInLoop(9, loop)).toBe(5);
  expect(keepInLoop(9, null)).toBe(9);
});

test('switching a track adds it or takes it out, and keeps the tracks in order', () => {
  expect(switched([], 2)).toEqual([2]);
  expect(switched([2], 0)).toEqual([0, 2]);
  expect(switched([0, 2], 2)).toEqual([0]);
});

test('settings that fit the tab are kept as they were', () => {
  const kept = {
    speed: 75,
    loop: { from: 2, to: 5 },
    metronome: true,
    countIn: true,
    muted: [1],
    soloed: [0, 2],
    fretboard: true,
  };
  expect(fitPractice(kept, 3, 8)).toEqual(kept);
});

test('a loop that reaches past the last bar is dropped, and the rest is kept', () => {
  const kept = { ...DEFAULT_PRACTICE, speed: 60, loop: { from: 6, to: 9 } };
  expect(fitPractice(kept, 1, 8)).toEqual({ ...DEFAULT_PRACTICE, speed: 60 });
  // The last bar itself still fits.
  expect(fitPractice({ ...kept, loop: { from: 6, to: 7 } }, 1, 8).loop).toEqual({ from: 6, to: 7 });
});

test('a loop that is not a range of whole bars is dropped', () => {
  for (const loop of [{ from: 3, to: 1 }, { from: -1, to: 2 }, { from: 1.5, to: 2 }, { from: 1 }, 'all', 4]) {
    expect(fitPractice({ ...DEFAULT_PRACTICE, loop }, 1, 8).loop).toBeNull();
  }
});

test('a mute or solo of a track the tab does not have is dropped, and the others are kept', () => {
  const fitted = fitPractice({ ...DEFAULT_PRACTICE, muted: [0, 3], soloed: [2, 1, 1, -1, 'x'] }, 2, 8);
  expect(fitted.muted).toEqual([0]);
  expect(fitted.soloed).toEqual([1]);
});

test('settings kept before the fretboard display existed, or with something else in its place, leave it off', () => {
  const { fretboard, ...older } = DEFAULT_PRACTICE;
  expect(fretboard).toBe(false);
  expect(fitPractice({ ...older, speed: 80 }, 1, 8)).toEqual({ ...DEFAULT_PRACTICE, speed: 80 });
  expect(fitPractice({ ...DEFAULT_PRACTICE, fretboard: 'yes' }, 1, 8).fretboard).toBe(false);
  expect(fitPractice({ ...DEFAULT_PRACTICE, fretboard: true }, 1, 8).fretboard).toBe(true);
});

test('a speed outside the range goes back to 100', () => {
  expect(fitPractice({ ...DEFAULT_PRACTICE, speed: 10 }, 1, 8).speed).toBe(100);
  expect(fitPractice({ ...DEFAULT_PRACTICE, speed: 200 }, 1, 8).speed).toBe(100);
  expect(fitPractice({ ...DEFAULT_PRACTICE, speed: '75' }, 1, 8).speed).toBe(100);
  expect(fitPractice({ ...DEFAULT_PRACTICE, speed: Number.NaN }, 1, 8).speed).toBe(100);
  expect(fitPractice({ ...DEFAULT_PRACTICE, speed: 25 }, 1, 8).speed).toBe(25);
  expect(fitPractice({ ...DEFAULT_PRACTICE, speed: 150 }, 1, 8).speed).toBe(150);
});

test('something that is not a setting at all gives the settings a tab starts with', () => {
  for (const kept of [null, undefined, 'fast', 7, [], { metronome: 'yes', countIn: 1 }]) {
    expect(fitPractice(kept, 2, 8)).toEqual(DEFAULT_PRACTICE);
  }
});

/** Bars as they are played, each 100 ticks long: `played(0, 1, 0, 1, 2)` is two bars repeated, then a third. */
function played(...bars: number[]): PlayedBar[] {
  return bars.map((index, nth) => ({ start: nth * 100, end: (nth + 1) * 100, masterBar: { index } }));
}

const ticks = (span: ReturnType<typeof loopSpan>) => span && [span.first.start, span.last.end];

test('without repeats a loop runs from the start of its first bar to the end of its last', () => {
  const tune = played(0, 1, 2, 3, 4);
  expect(ticks(loopSpan(tune, { from: 1, to: 3 }))).toEqual([100, 400]);
  expect(ticks(loopSpan(tune, { from: 2, to: 2 }))).toEqual([200, 300]);
  expect(ticks(loopSpan(tune, { from: 0, to: 4 }))).toEqual([0, 500]);
});

test('a repeat inside a loop is played with its repeats', () => {
  // Bar 1, then bars 2 and 3 twice, then bar 4.
  const tune = played(0, 1, 2, 1, 2, 3);
  expect(ticks(loopSpan(tune, { from: 0, to: 3 }))).toEqual([0, 600]);
  expect(ticks(loopSpan(tune, { from: 1, to: 2 }))).toEqual([100, 500]);
});

test('a loop that starts inside a repeat and ends after it uses the last time through', () => {
  // Bars 1 and 2 twice, then bar 3. A loop of bars 2 and 3 must not go back to bar 1.
  const tune = played(0, 1, 0, 1, 2);
  expect(ticks(loopSpan(tune, { from: 1, to: 2 }))).toEqual([300, 500]);
});

test('a loop that ends inside a repeat stops the first time its last bar is over', () => {
  // Bar 1, then bars 2 to 4 twice. A loop of bars 1 to 3 must not go on into bar 4.
  const tune = played(0, 1, 2, 3, 1, 2, 3, 4);
  expect(ticks(loopSpan(tune, { from: 0, to: 2 }))).toEqual([0, 300]);
});

test('a loop over two endings plays the time through that has its last bar', () => {
  // Bars 1 and 2, the first ending (bar 3), bars 1 and 2 again, the second ending (bar 4).
  const tune = played(0, 1, 2, 0, 1, 3);
  expect(ticks(loopSpan(tune, { from: 0, to: 3 }))).toEqual([0, 600]);
  expect(ticks(loopSpan(tune, { from: 1, to: 3 }))).toEqual([400, 600]);
});

test('bars that are never played one after the other still give a loop, from the first bar to the next playing of the last', () => {
  // The second ending is only reached by going back through bar 1, which is outside a loop of bars 3 and 4.
  const tune = played(0, 1, 2, 0, 1, 3);
  expect(ticks(loopSpan(tune, { from: 2, to: 3 }))).toEqual([200, 600]);
});

test('a loop whose first bar is never played gives nothing', () => {
  expect(loopSpan(played(0, 1, 3), { from: 2, to: 3 })).toBeNull();
  expect(loopSpan([], { from: 0, to: 0 })).toBeNull();
});
