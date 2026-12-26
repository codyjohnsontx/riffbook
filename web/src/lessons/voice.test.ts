import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { chosenVoice, createNarrator, keepChosenVoice, loadVoices, readingSeconds } from './voice.ts';
import type { Voice } from './voice.ts';

const heart: Voice = { id: 'heart', name: 'Heart', accent: 'American', recordings: 'heart/recordings.json' };
const emma: Voice = { id: 'emma', name: 'Emma', accent: 'British', recordings: 'emma/recordings.json' };

// The voice files are answered here, by path. A path that is not listed is a missing file.
let files: Record<string, () => Response>;
const fetchMock = vi.fn<typeof fetch>(async (input) => {
  const path = new URL(String(input), location.href).pathname;
  return files[path]?.() ?? new Response('Not found', { status: 404 });
});
const json = (value: unknown) => () =>
  new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });
const sound = () => () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
const fetched = () => fetchMock.mock.calls.map(([input]) => new URL(String(input), location.href).pathname);

/** What the narrator needs of the browser's sound output. Every recording is two seconds long. */
class FakeAudioContext {
  static made: FakeAudioContext[] = [];
  state = 'suspended';
  destination = {};
  started: FakeSource[] = [];
  volume = { gain: { value: 1 }, connect: vi.fn() };
  closed = false;
  /** Whether the browser lets the sound start. */
  static allowed = true;

  constructor() {
    FakeAudioContext.made.push(this);
  }
  createGain() {
    return this.volume;
  }
  createBufferSource() {
    return new FakeSource(this);
  }
  decodeAudioData() {
    return Promise.resolve({ duration: 2 });
  }
  resume() {
    if (FakeAudioContext.allowed) {
      this.state = 'running';
    }
    return Promise.resolve();
  }
  suspend() {
    this.state = 'suspended';
    return Promise.resolve();
  }
  close() {
    this.closed = true;
    return Promise.resolve();
  }
}

class FakeSource {
  buffer: unknown = null;
  onended: (() => void) | null = null;
  stopped = false;
  private context: FakeAudioContext;
  constructor(context: FakeAudioContext) {
    this.context = context;
  }
  connect = vi.fn();
  disconnect = vi.fn();
  start() {
    this.context.started.push(this);
  }
  stop() {
    this.stopped = true;
  }
}

beforeEach(() => {
  files = {};
  FakeAudioContext.made = [];
  FakeAudioContext.allowed = true;
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('AudioContext', FakeAudioContext);
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fetchMock.mockClear();
});

test('the voices are read from the list of voices', async () => {
  files['/voices/voices.json'] = json({ voices: [heart, emma, { id: 'broken' }, 'nonsense'] });
  expect(await loadVoices()).toEqual([heart, emma]);
});

test('a missing or unreadable list of voices means no voice', async () => {
  expect(await loadVoices()).toEqual([]);
  files['/voices/voices.json'] = () => new Response('<!doctype html>', { status: 200 });
  expect(await loadVoices()).toEqual([]);
  files['/voices/voices.json'] = json({ voices: 'none' });
  expect(await loadVoices()).toEqual([]);
});

test('the voice chosen before is kept on the device, and the first one is used until then', () => {
  expect(chosenVoice([])).toBeNull();
  expect(chosenVoice([heart, emma])).toBe(heart);
  keepChosenVoice(emma);
  expect(chosenVoice([heart, emma])).toBe(emma);
  // A voice that was taken away since falls back to the first.
  expect(chosenVoice([heart])).toBe(heart);
});

test('a sentence without a recording gets time to be read', () => {
  expect(readingSeconds('Listen.')).toBe(1.8);
  expect(readingSeconds('One two three four five six seven eight nine ten.')).toBeCloseTo(4.5);
});

test('only the chosen voice is fetched, and of it only the sentences of the lesson', async () => {
  files['/voices/heart/recordings.json'] = json({
    sentences: {
      'One.': { file: 'one.mp3', seconds: 2 },
      'Two.': { file: 'two.mp3', seconds: 2 },
      'Not in this lesson.': { file: 'other.mp3', seconds: 2 },
    },
  });
  files['/voices/heart/one.mp3'] = sound();
  files['/voices/heart/two.mp3'] = sound();
  files['/voices/heart/other.mp3'] = sound();
  const narrator = createNarrator();
  narrator.unlock();
  await narrator.load(heart, ['One.', 'Two.', 'Three.']);

  expect(fetched().sort()).toEqual(['/voices/heart/one.mp3', '/voices/heart/recordings.json', '/voices/heart/two.mp3']);
  expect(narrator.seconds('One.')).toBe(2);
  expect(narrator.seconds('Three.')).toBeNull();

  // A sentence fetched once is not fetched again.
  fetchMock.mockClear();
  await narrator.load(heart, ['One.', 'Two.']);
  expect(fetched()).toEqual(['/voices/heart/recordings.json']);
});

test('a recorded sentence is played and its end is told once', async () => {
  files['/voices/heart/recordings.json'] = json({ sentences: { 'One.': { file: 'one.mp3' } } });
  files['/voices/heart/one.mp3'] = sound();
  const narrator = createNarrator();
  narrator.unlock();
  await narrator.load(heart, ['One.']);
  const ended = vi.fn();

  expect(narrator.speak('One.', ended)).toBe('spoken');
  const [context] = FakeAudioContext.made;
  expect(context.started).toHaveLength(1);
  context.started[0].onended?.();
  expect(ended).toHaveBeenCalledTimes(1);
});

test('a sentence that is cancelled does not tell its end', async () => {
  files['/voices/heart/recordings.json'] = json({ sentences: { 'One.': { file: 'one.mp3' } } });
  files['/voices/heart/one.mp3'] = sound();
  const narrator = createNarrator();
  narrator.unlock();
  await narrator.load(heart, ['One.']);
  const ended = vi.fn();
  narrator.speak('One.', ended);
  const source = FakeAudioContext.made[0].started[0];

  narrator.cancel();
  expect(source.stopped).toBe(true);
  expect(source.onended).toBeNull();
  expect(ended).not.toHaveBeenCalled();
});

test('a missing recording, a missing list and a file that is not sound are all timed text', async () => {
  files['/voices/heart/recordings.json'] = json({ sentences: { 'One.': { file: 'gone.mp3' }, 'Two.': { file: 'page.mp3' } } });
  // A server that answers every unknown address with the app's page.
  files['/voices/heart/page.mp3'] = () => new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
  const narrator = createNarrator();
  narrator.unlock();
  await narrator.load(heart, ['One.', 'Two.', 'Three.']);
  const ended = vi.fn();
  expect(narrator.speak('One.', ended)).toBe('missing');
  expect(narrator.speak('Two.', ended)).toBe('missing');
  expect(narrator.speak('Three.', ended)).toBe('missing');

  await narrator.load(emma, ['One.']);
  expect(narrator.speak('One.', ended)).toBe('missing');
  expect(ended).not.toHaveBeenCalled();
  expect(FakeAudioContext.made[0].started).toEqual([]);
});

test('with no voice nothing is fetched', async () => {
  const narrator = createNarrator();
  narrator.unlock();
  await narrator.load(null, ['One.']);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(narrator.speak('One.', vi.fn())).toBe('missing');
});

test('a browser that does not start the sound is reported, and the sentence is not played', async () => {
  vi.useFakeTimers();
  FakeAudioContext.allowed = false;
  files['/voices/heart/recordings.json'] = json({ sentences: { 'One.': { file: 'one.mp3' } } });
  files['/voices/heart/one.mp3'] = sound();
  const narrator = createNarrator();
  narrator.unlock();
  const loading = narrator.load(heart, ['One.']);
  await vi.advanceTimersByTimeAsync(1000);
  await loading;
  expect(narrator.speak('One.', vi.fn())).toBe('blocked');
  expect(FakeAudioContext.made[0].started).toEqual([]);
});

test('a browser without sound output shows timed text and never speaks itself', async () => {
  vi.stubGlobal('AudioContext', undefined);
  const speak = vi.fn();
  vi.stubGlobal('speechSynthesis', { speak });
  const narrator = createNarrator();
  narrator.unlock();
  await narrator.load(heart, ['One.']);
  expect(narrator.speak('One.', vi.fn())).toBe('missing');
  expect(fetchMock).not.toHaveBeenCalled();
  expect(speak).not.toHaveBeenCalled();
});

test('pause holds the sound output, and close lets go of it', () => {
  const narrator = createNarrator();
  narrator.unlock();
  const [context] = FakeAudioContext.made;
  expect(context.state).toBe('running');
  narrator.pause();
  expect(context.state).toBe('suspended');
  narrator.resume();
  expect(context.state).toBe('running');
  narrator.close();
  expect(context.closed).toBe(true);
});

test('a muted sentence is silent and still runs to its end', async () => {
  files['/voices/heart/recordings.json'] = json({ sentences: { 'One.': { file: 'one.mp3' } } });
  files['/voices/heart/one.mp3'] = sound();
  const narrator = createNarrator();
  narrator.unlock();
  await narrator.load(heart, ['One.']);
  const ended = vi.fn();
  narrator.speak('One.', ended);
  const [context] = FakeAudioContext.made;
  const [source] = context.started;
  expect(context.volume.gain.value).toBe(1);

  narrator.setMuted(true);
  expect(context.volume.gain.value).toBe(0);
  expect(context.state).toBe('running');
  expect(source.stopped).toBe(false);
  source.onended?.();
  expect(ended).toHaveBeenCalledTimes(1);

  narrator.setMuted(false);
  expect(context.volume.gain.value).toBe(1);
});

test('a voice muted before the sound output is opened starts silent', () => {
  const narrator = createNarrator();
  narrator.setMuted(true);
  narrator.unlock();
  expect(FakeAudioContext.made[0].volume.gain.value).toBe(0);
});
