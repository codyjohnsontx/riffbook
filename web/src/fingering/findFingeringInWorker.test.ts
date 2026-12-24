import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { findFingeringInWorker } from './findFingeringInWorker.ts';
import './pathFinder.worker.ts';
import { tunings } from './tunings.ts';

// jsdom has no workers, so this stands in for one and lets each test decide how it ends.
class FakeWorker {
  static last: FakeWorker | undefined;
  onmessage?: (event: { data: unknown }) => void;
  onerror?: (event: { message: string }) => void;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    FakeWorker.last = this;
  }
}

beforeEach(() => {
  FakeWorker.last = undefined;
  vi.stubGlobal('Worker', FakeWorker);
});
afterEach(() => vi.unstubAllGlobals());

test('the worker fingers the passage it is sent, and is then stopped', async () => {
  const result = findFingeringInWorker([[66]], tunings[0], 2);
  const worker = FakeWorker.last!;
  vi.stubGlobal('postMessage', (data: unknown) => worker.onmessage!({ data: structuredClone(data) }));
  const [message] = worker.postMessage.mock.calls[0];
  self.onmessage!(new MessageEvent('message', { data: structuredClone(message) }));
  // The open first string is E (64), so a capo at 2 makes it F# (66).
  await expect(result).resolves.toEqual([[{ string: 1, fret: 0 }]]);
  expect(worker.terminate).toHaveBeenCalledOnce();
});

test('aborting stops the worker', async () => {
  const controller = new AbortController();
  const result = findFingeringInWorker([[64]], tunings[0], 0, controller.signal);
  controller.abort();
  await expect(result).rejects.toBe(controller.signal.reason);
  expect(FakeWorker.last!.terminate).toHaveBeenCalledOnce();
});

test('a signal that is already aborted starts no worker', async () => {
  const signal = AbortSignal.abort();
  await expect(findFingeringInWorker([[64]], tunings[0], 0, signal)).rejects.toBe(signal.reason);
  expect(FakeWorker.last).toBeUndefined();
});

test('a worker error rejects and stops the worker', async () => {
  const result = findFingeringInWorker([[64]], tunings[0]);
  FakeWorker.last!.onerror!({ message: 'broken' });
  await expect(result).rejects.toThrow('broken');
  expect(FakeWorker.last!.terminate).toHaveBeenCalledOnce();
});
