import { beforeEach, expect, test, vi } from 'vitest';
import { createSheet, readScore } from './engine.ts';
import type { SheetLook } from './engine.ts';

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
    renderer = { error: emitter() };
    constructor() {
      this.renderer.error.on(() => this.error.trigger());
      AlphaTabApi.made = this;
    }
    renderScore() {}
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

beforeEach(() => {
  onError.mockClear();
  const score = readScore(new TextEncoder().encode('3.3.4 5.3 7.3 8.3'), 'alphatex');
  createSheet(document.createElement('div'), score, 0, look, vi.fn(), onError);
});

test('a SoundFont that does not load is not reported as a failed drawing', () => {
  alphaTabApi.made.soundFontLoadFails();
  expect(onError).not.toHaveBeenCalled();
});

test('a drawing that fails is reported once', () => {
  alphaTabApi.made.drawingFails();
  expect(onError).toHaveBeenCalledTimes(1);
});
