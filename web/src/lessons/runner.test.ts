import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { LessonStep } from './lessonText.ts';
import { createLessonRunner, LISTEN_GAP_MS } from './runner.ts';
import type { ListenPart, Stage } from './runner.ts';
import { readingSeconds } from './voice.ts';
import type { Narrator, Spoken, Voice } from './voice.ts';

const heart: Voice = { id: 'heart', name: 'Heart', recordings: 'heart/recordings.json' };
const emma: Voice = { id: 'emma', name: 'Emma', recordings: 'emma/recordings.json' };

/** A voice that makes no sound: the test ends each sentence. Sentences in `silent` have no recording. */
function fakeNarrator(silent: string[] = [], how: Spoken = 'missing') {
  const said: string[] = [];
  let end: (() => void) | null = null;
  const narrator: Narrator = {
    unlock: vi.fn<Narrator['unlock']>(),
    load: vi.fn<Narrator['load']>(() => Promise.resolve()),
    seconds: (sentence) => (silent.includes(sentence) ? null : 2),
    speak(sentence, ended) {
      said.push(sentence);
      if (silent.includes(sentence)) {
        end = null;
        return how;
      }
      end = ended;
      return 'spoken';
    },
    pause: vi.fn<Narrator['pause']>(),
    resume: vi.fn<Narrator['resume']>(),
    setMuted: vi.fn<Narrator['setMuted']>(),
    cancel: vi.fn<Narrator['cancel']>(() => {
      end = null;
    }),
    close: vi.fn<Narrator['close']>(),
  };
  return {
    narrator,
    said,
    /** The recording of the sentence being said reaches its end. */
    endSentence: () => end?.(),
  };
}

/** A tab that plays nothing. The bars it is asked for are in `asked`, and the test ends them. */
function fakeStage(parts: ListenPart[] = []) {
  const asked: ListenPart[] = [];
  let heard: ((problem: string | null) => void) | null = null;
  const stage: Stage = {
    listens: () => parts,
    listen: (part) => {
      asked.push(part);
      return new Promise((resolve) => {
        heard = resolve;
      });
    },
    pause: vi.fn<Stage['pause']>(),
    resume: vi.fn<Stage['resume']>(),
    stop: vi.fn<Stage['stop']>(),
  };
  return { stage, asked, endBars: (problem: string | null = null) => heard?.(problem) };
}

const steps: LessonStep[] = [
  { sentence: 'One.', statements: ['root = Lesson([board, score])', 'board = Fretboard([a, b])', 'a = Chord("Am")', 'b = Chord("C")'] },
  { sentence: 'Two.', statements: ['score = Score("am-c-change", [hear])', 'hear = Listen(1, 2)'] },
  { sentence: 'Three.', statements: [] },
];

const after = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test('a lesson waits to be started', () => {
  const runner = createLessonRunner(steps, fakeNarrator().narrator, fakeStage().stage);
  expect(runner.getState()).toEqual({
    phase: 'idle',
    program: '',
    sentence: '',
    sentenceNumber: 0,
    sentenceCount: 3,
    muted: false,
    silent: null,
    listening: null,
    notice: null,
  });
});

test('each sentence is said in turn, with its statements appearing while it is said', async () => {
  const { narrator, said, endSentence } = fakeNarrator();
  const runner = createLessonRunner(steps, narrator, fakeStage().stage);
  const changes = vi.fn();
  runner.subscribe(changes);

  runner.start(heart);
  expect(runner.getState().phase).toBe('loading');
  expect(narrator.unlock).toHaveBeenCalledTimes(1);
  expect(narrator.load).toHaveBeenCalledWith(heart, ['One.', 'Two.', 'Three.']);
  await after(0);

  // The page comes with its first part. The other two statements are spread over the two seconds of the recording.
  expect(runner.getState()).toMatchObject({ phase: 'playing', sentence: 'One.', sentenceNumber: 1, silent: null });
  expect(runner.getState().program.split('\n')).toHaveLength(2);
  await after(700);
  expect(runner.getState().program.split('\n')).toHaveLength(3);
  await after(700);
  expect(runner.getState().program.split('\n')).toHaveLength(4);

  endSentence();
  await after(LISTEN_GAP_MS);
  expect(runner.getState()).toMatchObject({ sentence: 'Two.', sentenceNumber: 2 });
  endSentence();
  await after(LISTEN_GAP_MS);
  endSentence();
  await after(LISTEN_GAP_MS);

  expect(said).toEqual(['One.', 'Two.', 'Three.']);
  expect(runner.getState()).toMatchObject({ phase: 'done', sentence: 'Three.', sentenceNumber: 3 });
  expect(runner.getState().program.split('\n')).toHaveLength(6);
  expect(changes).toHaveBeenCalled();
});

test('a sentence that ends early still shows everything it draws', async () => {
  const { narrator, endSentence } = fakeNarrator();
  const runner = createLessonRunner(steps, narrator, fakeStage().stage);
  runner.start(heart);
  await after(0);
  endSentence();
  expect(runner.getState().program.split('\n')).toHaveLength(4);
});

test('the bars a sentence asks for are played before the next sentence starts', async () => {
  const { narrator, said, endSentence } = fakeNarrator();
  const hear = { key: 'hear', from: 1, to: 2 };
  const parts: ListenPart[] = [];
  const { stage, asked, endBars } = fakeStage(parts);
  const runner = createLessonRunner(steps, narrator, stage);
  runner.start(heart);
  await after(0);
  endSentence();
  await after(LISTEN_GAP_MS);

  // The second sentence puts the tab on the page, with the bars to hear.
  parts.push(hear);
  endSentence();
  await after(LISTEN_GAP_MS);
  expect(asked).toEqual([hear]);
  expect(runner.getState().listening).toEqual({ from: 1, to: 2 });
  await after(60_000);
  expect(said).toEqual(['One.', 'Two.']);

  endBars();
  await after(0);
  expect(runner.getState().listening).toBeNull();
  expect(said).toEqual(['One.', 'Two.', 'Three.']);

  // The same request is not played a second time after a later sentence.
  endSentence();
  await after(LISTEN_GAP_MS);
  expect(asked).toHaveLength(1);
  expect(runner.getState().phase).toBe('done');
});

test('bars that could not be played leave a note and the lesson goes on', async () => {
  const { narrator, said, endSentence } = fakeNarrator();
  const { stage, endBars } = fakeStage([{ key: 'hear', from: 7, to: 8 }]);
  const runner = createLessonRunner(steps, narrator, stage);
  runner.start(heart);
  await after(0);
  endSentence();
  await after(LISTEN_GAP_MS);
  endBars('The lesson asked to play bars 7 to 8: this exercise only has bars 1 to 4.');
  await after(0);
  expect(runner.getState().notice).toBe('The lesson asked to play bars 7 to 8: this exercise only has bars 1 to 4.');
  expect(said).toEqual(['One.', 'Two.']);
});

test('a sentence without a recording stays up for the time it takes to read', async () => {
  const { narrator, said } = fakeNarrator(['One.']);
  const runner = createLessonRunner(steps, narrator, fakeStage().stage);
  runner.start(heart);
  await after(0);
  expect(runner.getState()).toMatchObject({ sentence: 'One.', silent: 'missing' });

  await after(readingSeconds('One.') * 1000 - 1);
  expect(said).toEqual(['One.']);
  await after(1 + LISTEN_GAP_MS);
  expect(said).toEqual(['One.', 'Two.']);
  expect(runner.getState().silent).toBeNull();
});

test('a browser that gives no sound is told apart from a missing recording', async () => {
  const { narrator } = fakeNarrator(['One.'], 'blocked');
  const runner = createLessonRunner(steps, narrator, fakeStage().stage);
  runner.start(heart);
  await after(0);
  expect(runner.getState().silent).toBe('blocked');
});

test('with no voice every sentence is timed text', async () => {
  const { narrator, said } = fakeNarrator(['One.', 'Two.', 'Three.']);
  const runner = createLessonRunner(steps, narrator, fakeStage().stage);
  runner.start(null);
  expect(narrator.load).toHaveBeenCalledWith(null, ['One.', 'Two.', 'Three.']);
  await after(60_000);
  expect(said).toEqual(['One.', 'Two.', 'Three.']);
  expect(runner.getState().phase).toBe('done');
});

test('a pause holds the sentence, the timers and the bars, and a resume carries on', async () => {
  const { narrator, said } = fakeNarrator(['One.']);
  const { stage } = fakeStage();
  const runner = createLessonRunner(steps, narrator, stage);
  runner.start(heart);
  await after(0);
  await after(1000);

  runner.pause();
  expect(runner.getState().phase).toBe('paused');
  expect(narrator.pause).toHaveBeenCalledTimes(1);
  expect(stage.pause).toHaveBeenCalledTimes(1);
  await after(60_000);
  expect(said).toEqual(['One.']);

  runner.resume();
  expect(runner.getState().phase).toBe('playing');
  expect(narrator.resume).toHaveBeenCalledTimes(1);
  expect(stage.resume).toHaveBeenCalledTimes(1);
  await after(readingSeconds('One.') * 1000 - 1000 + LISTEN_GAP_MS);
  expect(said).toEqual(['One.', 'Two.']);
});

test('bars are not started while the lesson is paused', async () => {
  const { narrator, endSentence } = fakeNarrator();
  const { stage, asked } = fakeStage([{ key: 'hear', from: 1, to: 2 }]);
  const runner = createLessonRunner(steps, narrator, stage);
  runner.start(heart);
  await after(0);
  endSentence();
  runner.pause();
  await after(60_000);
  expect(asked).toEqual([]);

  runner.resume();
  await after(LISTEN_GAP_MS);
  expect(asked).toHaveLength(1);
});

test('mute is passed to the voice and kept when the lesson starts again', async () => {
  const { narrator } = fakeNarrator();
  const runner = createLessonRunner(steps, narrator, fakeStage().stage);
  runner.setMuted(true);
  expect(narrator.setMuted).toHaveBeenCalledWith(true);
  runner.start(heart);
  await after(0);
  expect(runner.getState().muted).toBe(true);
});

test('starting again begins from the first sentence and forgets the bars already played', async () => {
  const { narrator, said, endSentence } = fakeNarrator();
  const { stage, asked, endBars } = fakeStage([{ key: 'hear', from: 1, to: 2 }]);
  const runner = createLessonRunner(steps, narrator, stage);
  runner.start(heart);
  await after(0);
  endSentence();
  await after(LISTEN_GAP_MS);
  expect(asked).toHaveLength(1);

  runner.start(heart);
  expect(stage.stop).toHaveBeenCalled();
  expect(narrator.cancel).toHaveBeenCalled();
  expect(runner.getState()).toMatchObject({ phase: 'loading', sentenceNumber: 0, program: '', listening: null });
  // The bars given up by the restart do not move the new run on.
  endBars();
  await after(0);
  expect(said).toEqual(['One.', 'One.']);
  endSentence();
  await after(LISTEN_GAP_MS);
  expect(asked).toHaveLength(2);
});

test('another voice says the sentence again from its first word', async () => {
  const { narrator, said } = fakeNarrator();
  const runner = createLessonRunner(steps, narrator, fakeStage().stage);
  runner.start(heart);
  await after(0);
  await after(500);

  runner.setVoice(emma);
  expect(narrator.cancel).toHaveBeenCalled();
  // What the sentence draws is all shown while the new voice is fetched.
  expect(runner.getState().program.split('\n')).toHaveLength(4);
  expect(narrator.load).toHaveBeenLastCalledWith(emma, ['One.', 'Two.', 'Three.']);
  await after(0);
  expect(said).toEqual(['One.', 'One.']);

  // Choosing the voice that already reads changes nothing.
  runner.setVoice(emma);
  await after(0);
  expect(said).toEqual(['One.', 'One.']);
});

test('a voice chosen before the lesson starts is only fetched when it starts', async () => {
  const { narrator } = fakeNarrator();
  const runner = createLessonRunner(steps, narrator, fakeStage().stage);
  runner.setVoice(emma);
  expect(narrator.load).not.toHaveBeenCalled();
});

test('closing a lesson stops it', async () => {
  const { narrator, said, endSentence } = fakeNarrator();
  const { stage } = fakeStage();
  const runner = createLessonRunner(steps, narrator, stage);
  runner.start(heart);
  await after(0);
  runner.close();
  expect(runner.getState().phase).toBe('idle');
  expect(stage.stop).toHaveBeenCalled();
  endSentence();
  await after(60_000);
  expect(said).toEqual(['One.']);
});
