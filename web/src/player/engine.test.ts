import * as alphaTab from '@coderline/alphatab';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createSheet, DRAWING_GIVE_UP_AFTER_MS, readScore } from './engine.ts';
import type { Sheet, SheetLook } from './engine.ts';
import type { Score } from './notes.ts';

// AlphaTabApi only runs in a browser. This stand-in sends errors the way
// alphaTab 1.9.0 does: api.error gets the renderer's errors and also those of
// the player, such as a SoundFont that did not load; renderer.error gets only its own.
const alphaTabApi = vi.hoisted(() => {
  function emitter() {
    const listeners: (() => void)[] = [];
    return { on: (listener: () => void) => listeners.push(listener), trigger: () => listeners.forEach((each) => each()) };
  }
  class AlphaTabApi {
    static made: AlphaTabApi;
    error = emitter();
    postRenderFinished = emitter();
    renderer: { error: ReturnType<typeof emitter>; boundsLookup: unknown } = { error: emitter(), boundsLookup: null };
    constructor() {
      this.renderer.error.on(() => this.error.trigger());
      AlphaTabApi.made = this;
    }
    renderScore() {}
    destroy() {}
    drawingFinishes() {
      this.postRenderFinished.trigger();
    }
    soundFontLoadFails() {
      this.error.trigger();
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
const onError = vi.fn();
let score: Score;
let sheet: Sheet;

beforeEach(() => {
  vi.useFakeTimers();
  onError.mockClear();
  score = readScore(new TextEncoder().encode('3.3.4 5.3 7.3 8.3 | r.1 | r.1 | r.1 | 3.3.1'), 'alphatex');
  sheet = createSheet(document.createElement('div'), score, 0, look, vi.fn(), onError);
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
