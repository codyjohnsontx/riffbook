import { expect, test, vi } from 'vitest';
import type { Loop } from '../player/practice.ts';
import { createLessonStage } from './stage.ts';
import type { Desk } from './stage.ts';

/** A tab that plays nothing: it records what it was asked and lets the test end the bars. */
function fakeDesk(barCount = 4, ready = true) {
  const played: { range: Loop; ended: (heard: boolean) => void }[] = [];
  const desk: Desk = {
    listens: () => [{ key: 'hear', from: 1, to: 2 }],
    barCount: () => barCount,
    ready: () => Promise.resolve(ready),
    playBars: (range, ended) => played.push({ range, ended }),
    stopBars: vi.fn<Desk['stopBars']>(),
    pause: vi.fn<Desk['pause']>(),
    play: vi.fn<Desk['play']>(),
  };
  return { desk, played };
}

/** Lets what waits on a promise that is already kept go on. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function waitFor(answer: Promise<string | null>) {
  const got: { value?: string | null } = {};
  void answer.then((value) => {
    got.value = value;
  });
  return got;
}

test('the bars a lesson asks for are played once, counted from 0 for the player', async () => {
  const { stage, setDesk } = createLessonStage();
  const { desk, played } = fakeDesk();
  setDesk(desk);
  expect(stage.listens()).toEqual([{ key: 'hear', from: 1, to: 2 }]);

  const got = waitFor(stage.listen({ key: 'hear', from: 3, to: 4 }));
  await settled();
  expect(played.map((each) => each.range)).toEqual([{ from: 2, to: 3 }]);
  expect(got).toEqual({});

  played[0].ended(true);
  await settled();
  expect(got.value).toBeNull();
  // A second report of the same end changes nothing.
  played[0].ended(true);
  expect(desk.stopBars).not.toHaveBeenCalled();
});

test('bars the exercise does not have are not played, and the lesson is told why', async () => {
  const { stage, setDesk } = createLessonStage();
  const { desk, played } = fakeDesk(4);
  setDesk(desk);

  expect(await stage.listen({ key: 'a', from: 7, to: 8 })).toBe(
    'The lesson asked to play bars 7 to 8: this exercise only has bars 1 to 4.',
  );
  expect(await stage.listen({ key: 'b', from: 3, to: 2 })).toContain('only has bars 1 to 4');
  expect(await stage.listen({ key: 'c', from: 0, to: 1 })).toContain('only has bars 1 to 4');
  expect(await stage.listen({ key: 'd', from: 1.5, to: 2 })).toContain('only has bars 1 to 4');
  expect(played).toEqual([]);
});

test('without a tab, or without its sounds, the lesson goes on with a message', async () => {
  const { stage, setDesk } = createLessonStage();
  expect(stage.listens()).toEqual([]);
  expect(await stage.listen({ key: 'a', from: 1, to: 1 })).toBe('The lesson asked to play bar 1, but no tab is shown.');

  setDesk(fakeDesk(4, false).desk);
  expect(await stage.listen({ key: 'a', from: 1, to: 2 })).toBe('The sounds did not load, so bars 1 to 2 could not be played.');
});

test('bars that stop before their end are reported as not played', async () => {
  const { stage, setDesk } = createLessonStage();
  const { desk, played } = fakeDesk();
  setDesk(desk);
  const got = waitFor(stage.listen({ key: 'a', from: 1, to: 1 }));
  await settled();
  played[0].ended(false);
  await settled();
  expect(got.value).toBe('Bar 1 could not be played, so the lesson went on.');
});

test('a pause holds the bars and a resume carries on with them', async () => {
  const { stage, setDesk } = createLessonStage();
  const { desk, played } = fakeDesk();
  setDesk(desk);
  const got = waitFor(stage.listen({ key: 'a', from: 1, to: 2 }));
  await settled();

  vi.mocked(desk.pause).mockClear();
  stage.pause();
  expect(desk.pause).toHaveBeenCalledTimes(1);
  stage.resume();
  expect(desk.play).toHaveBeenCalledTimes(1);
  expect(played).toHaveLength(1);

  played[0].ended(true);
  await settled();
  expect(got.value).toBeNull();
});

test('bars that come up while the lesson is paused start when it goes on', async () => {
  const { stage, setDesk } = createLessonStage();
  const { desk, played } = fakeDesk();
  setDesk(desk);
  stage.pause();
  const got = waitFor(stage.listen({ key: 'a', from: 1, to: 2 }));
  await settled();
  expect(played).toEqual([]);
  expect(desk.pause).not.toHaveBeenCalled();

  stage.resume();
  await settled();
  expect(played).toHaveLength(1);
  expect(desk.play).not.toHaveBeenCalled();
  played[0].ended(true);
  await settled();
  expect(got.value).toBeNull();
});

/** A tab the learner is playing. It is still once `stopped` is called, some time after it was asked to pause. */
function playingDesk() {
  const { desk, played } = fakeDesk();
  let playing = true;
  let waiters: ((ready: boolean) => void)[] = [];
  desk.ready = () =>
    new Promise((resolve) => {
      if (playing) {
        waiters.push(resolve);
      } else {
        resolve(true);
      }
    });
  const stopped = () => {
    playing = false;
    waiters.forEach((tell) => tell(true));
    waiters = [];
  };
  return { desk, played, stopped, start: () => (playing = true) };
}

test('a tab the learner plays during a pause is made still before the lesson plays its bars', async () => {
  const { stage, setDesk } = createLessonStage();
  const { desk, played, stopped, start } = playingDesk();
  setDesk(desk);
  const got = waitFor(stage.listen({ key: 'a', from: 1, to: 2 }));
  // The sounds are ready only once the lesson is paused, and then the learner plays the tab.
  stage.pause();
  stopped();
  await settled();
  start();
  vi.mocked(desk.pause).mockClear();

  stage.resume();
  await settled();
  expect(desk.pause).toHaveBeenCalledTimes(1);
  expect(played).toEqual([]);

  stopped();
  await settled();
  expect(played.map((each) => each.range)).toEqual([{ from: 0, to: 1 }]);
  played[0].ended(true);
  await settled();
  expect(got.value).toBeNull();
});

test('a tab that is already playing when bars are asked for is made still first', async () => {
  const { stage, setDesk } = createLessonStage();
  const { desk, played, stopped } = playingDesk();
  setDesk(desk);
  void stage.listen({ key: 'a', from: 1, to: 2 });
  await settled();
  expect(desk.pause).toHaveBeenCalledTimes(1);
  expect(played).toEqual([]);
  stopped();
  await settled();
  expect(played).toHaveLength(1);
});

test('bars given up while the tab is made still are not started', async () => {
  const { stage, setDesk } = createLessonStage();
  const { desk, played, stopped } = playingDesk();
  setDesk(desk);
  stage.pause();
  const got = waitFor(stage.listen({ key: 'a', from: 1, to: 2 }));
  stage.resume();
  stage.stop();
  stopped();
  await settled();
  expect(played).toEqual([]);
  expect(got.value).toBeNull();
});

test('stopping gives up the bars and ends the wait', async () => {
  const { stage, setDesk } = createLessonStage();
  const { desk, played } = fakeDesk();
  setDesk(desk);
  const got = waitFor(stage.listen({ key: 'a', from: 1, to: 2 }));
  await settled();

  stage.stop();
  await settled();
  expect(desk.stopBars).toHaveBeenCalledTimes(1);
  expect(got.value).toBeNull();
  // The end the player reports for the bars it gave up is not taken for anything.
  played[0].ended(false);
});

test('a tab that is changed while the lesson plays it ends the wait with a message', async () => {
  const { stage, setDesk } = createLessonStage();
  const first = fakeDesk();
  setDesk(first.desk);
  const got = waitFor(stage.listen({ key: 'a', from: 1, to: 2 }));
  await settled();

  setDesk(fakeDesk().desk);
  await settled();
  expect(first.desk.stopBars).toHaveBeenCalledTimes(1);
  expect(got.value).toBe('The tab was changed while the lesson was playing it, so the lesson went on.');
});
