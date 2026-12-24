import type { Beat, Fingering } from './pathFinder.ts';
import type { Tuning } from './tunings.ts';

/** Runs `findFingering` off the main thread. Aborting stops the search and rejects with the signal's reason. */
export function findFingeringInWorker(
  beats: readonly Beat[],
  tuning: Tuning,
  capo = 0,
  signal?: AbortSignal,
): Promise<Fingering[]> {
  return new Promise<Fingering[]>((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = new Worker(new URL('./pathFinder.worker.ts', import.meta.url), { type: 'module' });
    const abort = () => {
      finish();
      reject(signal?.reason);
    };
    const finish = () => {
      worker.terminate();
      signal?.removeEventListener('abort', abort);
    };
    signal?.addEventListener('abort', abort);
    worker.onmessage = ({ data }: MessageEvent<Fingering[]>) => {
      finish();
      resolve(data);
    };
    worker.onerror = ({ message }) => {
      finish();
      reject(new Error(message || 'The fingering worker failed to start.'));
    };
    worker.postMessage([beats, tuning, capo]);
  });
}
