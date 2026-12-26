import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DEFAULT_PRACTICE } from './practice.ts';
import type { Practice } from './practice.ts';
import { loadPractice, savePractice } from './practiceStore.ts';

const slow: Practice = { ...DEFAULT_PRACTICE, speed: 60, loop: { from: 2, to: 5 }, muted: [1] };

// The test environment has no IndexedDB of its own. Each test gets an empty one.
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('what is saved for a tab is what is loaded for it', async () => {
  await savePractice('tab-a', slow);
  expect(await loadPractice('tab-a')).toEqual(slow);
});

test('each tab has its own settings', async () => {
  await savePractice('tab-a', slow);
  await savePractice('tab-b', { ...DEFAULT_PRACTICE, metronome: true });

  expect(await loadPractice('tab-a')).toEqual(slow);
  expect(await loadPractice('tab-b')).toEqual({ ...DEFAULT_PRACTICE, metronome: true });
});

test('a tab nothing was saved for gives nothing', async () => {
  expect(await loadPractice('tab-a')).toBeNull();
  await savePractice('tab-a', slow);
  expect(await loadPractice('tab-b')).toBeNull();
});

test('of several saves made one after the other, the last is the one kept', async () => {
  for (const speed of [50, 55, 60, 65]) {
    void savePractice('tab-a', { ...DEFAULT_PRACTICE, speed });
  }
  // Not waited for: a tab opened again straight away still gets the last save.
  expect(await loadPractice('tab-a')).toEqual({ ...DEFAULT_PRACTICE, speed: 65 });
});

test('a browser without IndexedDB loads nothing and saves without an error', async () => {
  vi.stubGlobal('indexedDB', undefined);

  await expect(savePractice('tab-a', slow)).resolves.toBeUndefined();
  expect(await loadPractice('tab-a')).toBeNull();
});

test('a browser that refuses to open the storage loads nothing and saves without an error', async () => {
  // Firefox in a private window, for one, fails the request to open a database.
  const refusing = {
    open() {
      const request = { error: new DOMException('Refused', 'InvalidStateError') } as unknown as IDBOpenDBRequest;
      queueMicrotask(() => request.onerror?.(new Event('error')));
      return request;
    },
  };
  vi.stubGlobal('indexedDB', refusing);

  await expect(savePractice('tab-a', slow)).resolves.toBeUndefined();
  expect(await loadPractice('tab-a')).toBeNull();
});

test('a browser that throws on the way to the storage loads nothing and saves without an error', async () => {
  vi.stubGlobal('indexedDB', {
    open() {
      throw new DOMException('Denied', 'SecurityError');
    },
  });

  await expect(savePractice('tab-a', slow)).resolves.toBeUndefined();
  expect(await loadPractice('tab-a')).toBeNull();
});

test('a save that fails does not stop the next one', async () => {
  vi.stubGlobal('indexedDB', undefined);
  await savePractice('tab-a', slow);

  vi.stubGlobal('indexedDB', new IDBFactory());
  await savePractice('tab-a', slow);
  expect(await loadPractice('tab-a')).toEqual(slow);
});
