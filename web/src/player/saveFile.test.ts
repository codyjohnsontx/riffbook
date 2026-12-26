import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { saveFile } from './saveFile.ts';

// The test environment has no downloads. These stand in for the two parts of
// the browser a download goes through.
const made: Blob[] = [];
const createObjectURL = vi.fn((blob: Blob) => `blob:riffbook/${made.push(blob)}`);
const revokeObjectURL = vi.fn();
let clicked: { href: string; download: string; inPage: boolean }[];

beforeEach(() => {
  made.length = 0;
  clicked = [];
  vi.useFakeTimers();
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push({ href: this.href, download: this.download, inPage: this.isConnected });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

test('the bytes are handed to the browser as a download with the given name and type', async () => {
  saveFile(new Uint8Array([77, 84, 104, 100]), 'Porch Steps.mid', 'audio/midi');

  expect(clicked).toEqual([{ href: 'blob:riffbook/1', download: 'Porch Steps.mid', inPage: true }]);
  expect(made[0].type).toBe('audio/midi');
  expect(Array.from(new Uint8Array(await made[0].arrayBuffer()))).toEqual([77, 84, 104, 100]);
});

test('only the bytes given are in the file, not the rest of the memory they were cut from', async () => {
  const memory = new Uint8Array([1, 2, 3, 4, 5, 6]);
  saveFile(memory.subarray(2, 4), 'a.gp', 'application/octet-stream');

  expect(Array.from(new Uint8Array(await made[0].arrayBuffer()))).toEqual([3, 4]);
});

test('nothing is left on the page, and the file is freed once the browser has had time to take it', () => {
  saveFile(new Uint8Array([1]), 'a.gp', 'application/octet-stream');

  expect(document.querySelector('a')).toBeNull();
  expect(revokeObjectURL).not.toHaveBeenCalled();
  vi.advanceTimersByTime(60_000);
  expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:riffbook/1');
});
