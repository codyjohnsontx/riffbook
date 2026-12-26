import * as alphaTab from '@coderline/alphatab';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import type { Sheet, SheetEvents } from '../player/engine.ts';
import type { LessonEntry } from './catalog.ts';
import { LessonView } from './LessonView.tsx';
import type { Narrator, Voice } from './voice.ts';

alphaTab.Logger.logLevel = alphaTab.LogLevel.None;

// alphaTab cannot draw or play in the test environment, so the sheet is a
// stand-in that records what it is asked. Reading the exercises is alphaTab's own.
const sheet = {
  showTrack: vi.fn<Sheet['showTrack']>(),
  barRect: vi.fn<Sheet['barRect']>(() => ({ x: 0, y: 0, width: 100, height: 80 })),
  barAt: vi.fn<Sheet['barAt']>(() => null),
  play: vi.fn<Sheet['play']>(),
  pause: vi.fn<Sheet['pause']>(),
  seekBar: vi.fn<Sheet['seekBar']>(),
  restart: vi.fn<Sheet['restart']>(),
  setPractice: vi.fn<Sheet['setPractice']>(),
  loadSound: vi.fn<Sheet['loadSound']>(),
  playBars: vi.fn<Sheet['playBars']>(),
  stopBars: vi.fn<Sheet['stopBars']>(),
  destroy: vi.fn<Sheet['destroy']>(),
};
/** What the tab on the page was last given to report to. */
let events: SheetEvents;
const createSheet = vi.hoisted(() => vi.fn());
vi.mock('../player/engine.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../player/engine.ts')>()),
  createSheet,
}));

const heart: Voice = { id: 'heart', name: 'Heart', accent: 'American', recordings: 'heart/recordings.json' };
const emma: Voice = { id: 'emma', name: 'Emma', recordings: 'emma/recordings.json' };

// The lesson and the list of voices are answered here, by path.
let files: Record<string, () => Response>;
const fetchMock = vi.fn<typeof fetch>(async (input) => files[String(input)]?.() ?? new Response('Not found', { status: 404 }));
const text = (body: string) => () => new Response(body, { status: 200 });
const voices = (list: Voice[]) => () =>
  new Response(JSON.stringify({ voices: list }), { status: 200, headers: { 'Content-Type': 'application/json' } });

const entry: LessonEntry = {
  id: 'two-chords',
  title: 'Two chords',
  kind: 'Chord change',
  blurb: 'A minor and C.',
  file: '/lesson-files/two-chords.lesson.txt',
};

const lesson = `
This is A minor.
root = Lesson([board, score, tip])
board = Fretboard([am, c], "A minor to C")
am = Chord("Am")
Listen to the change.
c = Chord("C")
score = Score("am-c-change", [hear, change])
hear = Listen(1, 2)
change = Bars(1, 2, "the change")
Now try it yourself.
tip = Tip("Press Loop beside bars 1 to 2, then Play.")
`;

/** A voice that makes no sound. The test ends each sentence, and sentences in `silent` have no recording. */
function fakeNarrator(silent: string[] = []) {
  let end: (() => void) | null = null;
  const narrator: Narrator = {
    unlock: vi.fn<Narrator['unlock']>(),
    load: vi.fn<Narrator['load']>(() => Promise.resolve()),
    seconds: () => 0.01,
    speak(sentence, ended) {
      if (silent.includes(sentence)) {
        return 'missing';
      }
      end = ended;
      return 'spoken';
    },
    pause: vi.fn<Narrator['pause']>(),
    resume: vi.fn<Narrator['resume']>(),
    setMuted: vi.fn<Narrator['setMuted']>(),
    cancel: vi.fn<Narrator['cancel']>(),
    close: vi.fn<Narrator['close']>(),
  };
  return { narrator, endSentence: () => act(() => end?.()) };
}

const sentence = () => document.querySelector('.lesson-sentence')!;
const said = () => document.querySelector('.lesson-said')!.textContent;
const key = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const cards = () => [...document.querySelectorAll('.lesson-card')].map((card) => card.getAttribute('aria-label'));

async function open(narrator: Narrator, shown = entry) {
  render(<LessonView entry={shown} narrator={() => narrator} />);
  await waitFor(() => expect(key('Start').disabled).toBe(false));
}

beforeEach(() => {
  files = { [entry.file]: text(lesson), '/voices/voices.json': voices([heart, emma]) };
  vi.stubGlobal('fetch', fetchMock);
  localStorage.clear();
  createSheet.mockImplementation((...given: unknown[]) => {
    events = given[4] as SheetEvents;
    return sheet;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test('a lesson waits for Start, with its name, its voices and what it is about', async () => {
  await open(fakeNarrator().narrator);

  expect(screen.getByRole('heading', { name: 'Two chords' })).toBeDefined();
  expect(screen.getByText('Chord change lesson')).toBeDefined();
  expect(sentence().textContent).toContain('A minor and C. Press Start.');
  expect(screen.getByText('3 sentences')).toBeDefined();
  const list = screen.getByRole('combobox', { name: 'Voice' }) as HTMLSelectElement;
  expect([...list.options].map((option) => option.textContent)).toEqual(['Heart, American', 'Emma']);
  expect(key('Restart').disabled).toBe(true);
  expect(key('Mute').getAttribute('aria-pressed')).toBe('false');
  expect(cards()).toEqual([]);
});

test('each sentence is shown while it is said, with the parts it brings', async () => {
  const { narrator, endSentence } = fakeNarrator();
  await open(narrator);

  fireEvent.click(key('Start'));
  expect(narrator.unlock).toHaveBeenCalledTimes(1);
  expect(narrator.load).toHaveBeenCalledWith(heart, ['This is A minor.', 'Listen to the change.', 'Now try it yourself.']);
  await waitFor(() => expect(sentence().textContent).toBe('This is A minor.'));
  expect(screen.getByText('Sentence 1 of 3')).toBeDefined();
  // The recording is heard, so a screen reader does not read the sentence over it.
  expect(sentence().getAttribute('aria-live')).toBe('off');
  await waitFor(() => expect(cards()).toEqual(['A minor to C']));
  const board = screen.getByRole('region', { name: 'A minor to C' });
  await waitFor(() => expect(within(board).getByText(/^A minor chord: string 5 open/)).toBeDefined());
  expect(board.querySelectorAll('.fretboard-dot:not(.lesson-sign):not(.muted)')).toHaveLength(5);

  await endSentence();
  await waitFor(() => expect(sentence().textContent).toBe('Listen to the change.'));
  await waitFor(() => expect(cards()).toEqual(['A minor to C', 'A minor to C']));
  expect(board.querySelectorAll('.fretboard-dot.diamond:not(.lesson-sign)')).toHaveLength(2);
  expect(key('Pause')).toBeDefined();
  expect(key('Restart').disabled).toBe(false);
});

test('the bars a sentence asks for are played on the tab before the next sentence', async () => {
  const { narrator, endSentence } = fakeNarrator();
  await open(narrator);
  fireEvent.click(key('Start'));
  await waitFor(() => expect(sentence().textContent).toBe('This is A minor.'));
  await endSentence();
  await waitFor(() => expect(sentence().textContent).toBe('Listen to the change.'));
  await waitFor(() => expect(createSheet).toHaveBeenCalled());
  await endSentence();

  // The bars wait for the sounds of the tab.
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(sheet.playBars).not.toHaveBeenCalled();
  act(() => events.onSound({ status: 'ready' }));
  await waitFor(() => expect(sheet.playBars).toHaveBeenCalledTimes(1));
  expect(sheet.playBars.mock.calls[0][0]).toEqual({ from: 0, to: 1 });
  expect(screen.getByText(/The lesson is playing bars 1 to 2\./)).toBeDefined();
  // The keys of the tab wait while the lesson is read.
  expect(key('Play').disabled).toBe(true);
  expect(key('Loop bars 1 to 2').disabled).toBe(true);
  expect(sentence().textContent).toBe('Listen to the change.');

  act(() => sheet.playBars.mock.calls[0][1](true));
  await waitFor(() => expect(sentence().textContent).toBe('Now try it yourself.'));
  await endSentence();
  await waitFor(() => expect(said()).toBe('The lesson has finished. The keys of the tab still work.'));
  expect(cards()).toEqual(['A minor to C', 'A minor to C', 'Your turn']);
  expect(key('Start again')).toBeDefined();

  // The bars the lesson pointed at are marked on the sheet once it is drawn.
  act(() => events.onDrawn());
  expect(document.querySelectorAll('.sheet-pointed')).toHaveLength(1);

  // The learner's own practice: loop the bars the lesson pointed at, slower.
  expect(key('Play').disabled).toBe(false);
  fireEvent.click(key('Loop bars 1 to 2'));
  expect(key('Loop bars 1 to 2').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(key('Slower by 10 percent'));
  expect(screen.getByText(/^Speed 90%/)).toBeDefined();
  expect(sheet.setPractice).toHaveBeenLastCalledWith(expect.objectContaining({ speed: 90, loop: { from: 0, to: 1 } }));
  fireEvent.click(key('Play'));
  expect(sheet.play).toHaveBeenCalledTimes(1);

  // From the slowest speed the same keys lead back to the tab's own tempo.
  while (!key('Slower by 10 percent').disabled) {
    fireEvent.click(key('Slower by 10 percent'));
  }
  expect(screen.getByText(/^Speed 30%/)).toBeDefined();
  for (let step = 0; step < 7; step += 1) {
    fireEvent.click(key('Faster by 10 percent'));
  }
  expect(screen.getByText(/^Speed 100%/)).toBeDefined();
});

test('while the lesson is paused in its bars, the keys of the tab wait until Resume carries the bars on', async () => {
  files[entry.file] = text(lesson.replace('am-c-change', 'gravel-road'));
  const { narrator, endSentence } = fakeNarrator();
  await open(narrator);
  fireEvent.click(key('Start'));
  await waitFor(() => expect(sentence().textContent).toBe('This is A minor.'));
  await endSentence();
  await waitFor(() => expect(createSheet).toHaveBeenCalled());
  await endSentence();
  act(() => {
    events.onDrawn();
    events.onSound({ status: 'ready' });
  });
  await waitFor(() => expect(sheet.playBars).toHaveBeenCalledTimes(1));
  act(() => events.onPlaying(true));
  expect(screen.getByText(/The lesson is playing bars 1 to 2\./)).toBeDefined();

  const tabKeys = ['Play', 'Go back to the start', 'Loop bars 1 to 2', '1 Outline'];
  const disabled = () => tabKeys.map((name) => key(name).disabled);
  sheet.pause.mockClear();
  fireEvent.click(key('Pause'));
  expect(sheet.pause).toHaveBeenCalledTimes(1);
  act(() => events.onPlaying(false));
  expect(disabled()).toEqual([true, true, true, true]);
  expect(key('Slower by 10 percent').disabled).toBe(false);
  expect(screen.queryByText(/The lesson is playing/)).toBeNull();
  expect(screen.getByText(/^Bar 1 of 4\./)).toBeDefined();
  sheet.barAt.mockReturnValueOnce(3);
  fireEvent.click(document.querySelector('.sheet-page')!);
  expect(sheet.barAt).toHaveBeenCalledTimes(1);
  expect(sheet.seekBar).not.toHaveBeenCalled();

  fireEvent.click(key('Resume'));
  expect(sheet.play).toHaveBeenCalledTimes(1);
  act(() => events.onPlaying(true));
  expect(screen.getByText(/The lesson is playing bars 1 to 2\./)).toBeDefined();
  expect(disabled()).toEqual([true, true, true, true]);

  // In a pause between bars the tab is the learner's.
  act(() => {
    events.onPlaying(false);
    sheet.playBars.mock.calls[0][1](true);
  });
  await waitFor(() => expect(sentence().textContent).toBe('Now try it yourself.'));
  fireEvent.click(key('Pause'));
  expect(disabled()).toEqual([false, false, false, false]);
  fireEvent.click(key('Play'));
  act(() => events.onPlaying(true));
  sheet.pause.mockClear();
  fireEvent.click(key('Pause'));
  expect(sheet.pause).toHaveBeenCalledTimes(1);
});

test('the message that the browser holds the sound back goes away when the lesson plays the tab again', async () => {
  files[entry.file] = text(`
Listen to the first bar.
root = Lesson([score])
score = Score("am-c-change", [first])
first = Listen(1, 1)
Now the second.
score = Score("am-c-change", [first, second])
second = Listen(2, 2)
`);
  const { narrator, endSentence } = fakeNarrator();
  await open(narrator);
  const heldBack = () => screen.queryByText(/The browser is holding the sound back/);
  fireEvent.click(key('Start'));
  await waitFor(() => expect(createSheet).toHaveBeenCalled());
  act(() => events.onSound({ status: 'ready' }));
  await endSentence();
  await waitFor(() => expect(sheet.playBars).toHaveBeenCalledTimes(1));
  act(() => {
    events.onHeld();
    sheet.playBars.mock.calls[0][1](false);
  });
  expect(heldBack()).not.toBeNull();

  await waitFor(() => expect(sentence().textContent).toBe('Now the second.'));
  await endSentence();
  await waitFor(() => expect(sheet.playBars).toHaveBeenCalledTimes(2));
  expect(heldBack()).toBeNull();

  fireEvent.click(key('Pause'));
  act(() => events.onHeld());
  expect(heldBack()).not.toBeNull();
  fireEvent.click(key('Resume'));
  expect(sheet.play).toHaveBeenCalledTimes(1);
  expect(heldBack()).toBeNull();
});

test('sounds that do not load leave a note and the lesson goes on', async () => {
  const { narrator, endSentence } = fakeNarrator();
  await open(narrator);
  fireEvent.click(key('Start'));
  await waitFor(() => expect(sentence().textContent).toBe('This is A minor.'));
  await endSentence();
  await waitFor(() => expect(createSheet).toHaveBeenCalled());
  await endSentence();

  act(() => events.onSound({ status: 'failed' }));
  await waitFor(() => expect(sentence().textContent).toBe('Now try it yourself.'));
  expect(said()).toBe('The sounds did not load, so bars 1 to 2 could not be played.');
  expect(sheet.playBars).not.toHaveBeenCalled();
  expect(key('Load the sounds again')).toBeDefined();
});

test('a sentence without a recording is shown as timed text, and the page says so', async () => {
  const { narrator } = fakeNarrator(['This is A minor.']);
  await open(narrator);
  fireEvent.click(key('Start'));
  await waitFor(() => expect(sentence().textContent).toBe('This is A minor.'));

  expect(said()).toBe('This sentence has no recording, so it is shown as timed text.');
  expect(sentence().getAttribute('aria-live')).toBe('polite');
});

test('with no voice installed the lesson is timed text, and there is no voice to choose', async () => {
  delete files['/voices/voices.json'];
  const { narrator } = fakeNarrator(['This is A minor.']);
  await open(narrator);

  expect(screen.queryByRole('combobox', { name: 'Voice' })).toBeNull();
  expect(said()).toBe('No voice is installed, so each sentence is shown as timed text.');
  fireEvent.click(key('Start'));
  expect(narrator.load).toHaveBeenCalledWith(null, expect.any(Array));
  await waitFor(() => expect(sentence().textContent).toBe('This is A minor.'));
  expect(said()).toBe('No voice is installed, so each sentence is shown as timed text.');
});

test('Pause holds the lesson, Resume carries on, and Mute keeps the timing', async () => {
  const { narrator } = fakeNarrator();
  await open(narrator);
  fireEvent.click(key('Start'));
  await waitFor(() => expect(key('Pause')).toBeDefined());

  fireEvent.click(key('Pause'));
  expect(narrator.pause).toHaveBeenCalledTimes(1);
  expect(said()).toBe('Paused.');
  fireEvent.click(key('Resume'));
  expect(narrator.resume).toHaveBeenCalledTimes(1);
  expect(key('Pause')).toBeDefined();

  fireEvent.click(key('Mute'));
  expect(narrator.setMuted).toHaveBeenLastCalledWith(true);
  expect(key('Mute').getAttribute('aria-pressed')).toBe('true');
  expect(said()).toBe('Voice muted. The sentences keep their timing.');
  // The muted recording is not heard, so the sentence is read out by a screen reader.
  expect(sentence().getAttribute('aria-live')).toBe('polite');
});

test('Restart begins again from the first sentence', async () => {
  const { narrator, endSentence } = fakeNarrator();
  await open(narrator);
  fireEvent.click(key('Start'));
  await waitFor(() => expect(sentence().textContent).toBe('This is A minor.'));
  await endSentence();
  await waitFor(() => expect(sentence().textContent).toBe('Listen to the change.'));

  fireEvent.click(key('Restart'));
  await waitFor(() => expect(sentence().textContent).toBe('This is A minor.'));
  expect(screen.getByText('Sentence 1 of 3')).toBeDefined();
  await waitFor(() => expect(cards()).toEqual(['A minor to C']));
});

test('the chosen voice is kept on the device and reads the lesson', async () => {
  const { narrator } = fakeNarrator();
  await open(narrator);
  fireEvent.change(screen.getByRole('combobox', { name: 'Voice' }), { target: { value: 'emma' } });
  expect(localStorage.getItem('riffbook-lesson-voice')).toBe('emma');

  fireEvent.click(key('Start'));
  expect(narrator.load).toHaveBeenCalledWith(emma, expect.any(Array));
});

test('a lesson that names things Riffbook does not have says so and draws the rest', async () => {
  files[entry.file] = text(`
This asks for things that are not there.
root = Lesson([board, noScore, piano, tip])
board = Fretboard([bebop, em], "Unknown names")
bebop = Scale("A", "bebop", 5)
em = Chord("Em")
noScore = Score("campfire-song")
piano = Piano("C4")
tip = Tip("The rest still works.")
`);
  const { narrator, endSentence } = fakeNarrator();
  await open(narrator);
  fireEvent.click(key('Start'));
  await waitFor(() => expect(sentence().textContent).toBe('This asks for things that are not there.'));
  await endSentence();

  await waitFor(() => expect(said()).toBe('The lesson has finished. The keys of the tab still work.'));
  const alerts = screen.getAllByRole('alert').map((alert) => alert.textContent);
  expect(alerts.some((alert) => alert?.includes('"bebop"'))).toBe(true);
  expect(alerts).toContain(
    'There is no exercise called "campfire-song". Riffbook has: pentatonic-climb, am-c-change, gravel-road.',
  );
  const problems = screen.getByRole('alert', { name: 'Problems in the lesson' });
  expect(problems.textContent).toContain(
    '"Piano" is not a part a lesson can use. The parts are: Lesson, Fretboard, Scale, Chord, Mark, Shared, Score, Bars, Listen, Tip.',
  );
  expect(problems.textContent).not.toContain('\u2014');
  expect(cards()).toEqual(['Unknown names', 'Tab', 'Your turn', 'Problems in the lesson']);
  expect(screen.getByText('The rest still works.')).toBeDefined();
  expect(document.querySelectorAll('.lesson-board .fretboard-dot:not(.lesson-sign):not(.muted)')).toHaveLength(6);
});

test('a lesson that does not load says so, and Try again fetches it again', async () => {
  delete files[entry.file];
  render(<LessonView entry={entry} narrator={() => fakeNarrator().narrator} />);

  expect((await screen.findByRole('alert')).textContent).toBe(
    'Riffbook could not load this lesson. The rest of Riffbook still works.',
  );
  expect(screen.getByRole('heading', { name: 'Two chords' })).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();

  files[entry.file] = text(lesson);
  fireEvent.click(key('Try again'));
  await waitFor(() => expect(key('Start').disabled).toBe(false));
});

test('a file that is not a lesson counts as one that did not load', async () => {
  files[entry.file] = text('<!doctype html><html><body>Riffbook</body></html>');
  render(<LessonView entry={entry} narrator={() => fakeNarrator().narrator} />);
  expect((await screen.findByRole('alert')).textContent).toContain('could not load this lesson');
});

test('closing the lesson stops its voice and lets go of the sound', async () => {
  const { narrator } = fakeNarrator();
  const { unmount } = render(<LessonView entry={entry} narrator={() => narrator} />);
  await waitFor(() => expect(key('Start').disabled).toBe(false));
  fireEvent.click(key('Start'));
  await waitFor(() => expect(sentence().textContent).toBe('This is A minor.'));

  unmount();
  expect(narrator.cancel).toHaveBeenCalled();
  expect(narrator.close).toHaveBeenCalledTimes(1);
});

test.each([
  // The window's height, and what is then at its top, under the sentence: all of the fretboard's part, or only its neck.
  { height: 500, shown: 'the part' },
  { height: 220, shown: 'the neck' },
])('when bars play in a window $height px high, $shown of the fretboard is brought under the sentence', async ({ height, shown }) => {
  // The window starts 80 px down the page and has been scrolled by 300 px. The sentence covers its first 40 px.
  // The neck starts 35 px under the top of its part and is 170 px high.
  const places: Record<string, [number, number]> = {
    'lesson-scroll': [80, height],
    'lesson-board': [-150, 260],
    'fretboard-neck': [-115, 170],
  };
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const [top, tall] = places[Object.keys(places).find((name) => this.classList.contains(name)) ?? ''] ?? [0, 0];
    return new DOMRect(0, top, 600, tall);
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(height);
  const scrollTo = vi.fn();
  Element.prototype.scrollTo = scrollTo;
  onTestFinished(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(Element.prototype, 'scrollTo');
  });

  const { narrator, endSentence } = fakeNarrator();
  await open(narrator);
  document.querySelector('.lesson-scroll')!.scrollTop = 300;
  fireEvent.click(key('Start'));
  await waitFor(() => expect(sentence().textContent).toBe('This is A minor.'));
  await endSentence();
  await waitFor(() => expect(createSheet).toHaveBeenCalled());
  act(() => events.onSound({ status: 'ready' }));
  scrollTo.mockClear();
  await endSentence();
  await waitFor(() => expect(sheet.playBars).toHaveBeenCalled());

  // Scrolling by this much puts it at 120 px, where the sentence ends.
  const top = shown === 'the part' ? 300 - 150 - 120 : 300 - 115 - 120;
  expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top }));
});
