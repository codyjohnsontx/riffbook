// Reads a lesson out: one sentence at a time, with the statements of the
// sentence appearing while it is said, and the bars a sentence asks for
// played before the next one starts. Nothing here uses React, OpenUI or
// alphaTab. The voice is a Narrator (voice.ts), and the bars are played by
// whatever the page hands in as the Stage.
import { programAt, revealTimes } from './lessonText.ts';
import type { LessonStep } from './lessonText.ts';
import { readingSeconds } from './voice.ts';
import type { Narrator, Voice } from './voice.ts';

export type LessonPhase = 'idle' | 'loading' | 'playing' | 'paused' | 'done';

export type LessonState = {
  phase: LessonPhase;
  /** The OpenUI Lang statements that have appeared so far. */
  program: string;
  /** The sentence being said, or the last one said. Empty until the lesson starts. */
  sentence: string;
  /** The number of that sentence, counted from 1, and 0 before the first. */
  sentenceNumber: number;
  sentenceCount: number;
  muted: boolean;
  /** Why that sentence is shown as timed text and not read out: it has no recording, or the browser gives no sound. */
  silent: 'missing' | 'blocked' | null;
  /** The bars the lesson asked for and has not finished with, counted from 1, or null. They stay set while their sounds load and while the lesson is paused in them. */
  listening: { from: number; to: number } | null;
  /** Why bars the lesson asked for were not played, when they were not. */
  notice: string | null;
};

/** Bars a lesson asks to be played, counted from 1 as a lesson writes them. `key` tells one request from another. */
export type ListenPart = { key: string; from: number; to: number };

/** What plays the bars of a lesson. */
export type Stage = {
  /** The bars the statements on the screen ask to be played, in the order they are written. */
  listens(): ListenPart[];
  /** Plays the bars once. Answers null once they were heard to the end, or why they were not played. */
  listen(part: ListenPart): Promise<string | null>;
  pause(): void;
  resume(): void;
  /** Gives up the bars being played. */
  stop(): void;
};

/** A timer that stands still while the lesson is paused. */
export type Clock = {
  setTimeout(run: () => void, ms: number): number;
  clearTimeout(id: number): void;
  pause(): void;
  resume(): void;
  /** Drops every timer. */
  reset(): void;
};

export function createClock(): Clock {
  type Timer = { run: () => void; left: number; since: number; handle: ReturnType<typeof setTimeout> | null };
  const timers = new Map<number, Timer>();
  let next = 1;
  let paused = false;

  function arm(id: number, timer: Timer) {
    timer.since = Date.now();
    timer.handle = setTimeout(() => {
      timers.delete(id);
      timer.run();
    }, timer.left);
  }

  return {
    setTimeout(run, ms) {
      const id = next++;
      const timer: Timer = { run, left: Math.max(0, ms), since: 0, handle: null };
      timers.set(id, timer);
      if (!paused) {
        arm(id, timer);
      }
      return id;
    },
    clearTimeout(id) {
      const timer = timers.get(id);
      if (timer?.handle) {
        clearTimeout(timer.handle);
      }
      timers.delete(id);
    },
    pause() {
      if (paused) {
        return;
      }
      paused = true;
      for (const timer of timers.values()) {
        if (timer.handle) {
          clearTimeout(timer.handle);
          timer.handle = null;
          timer.left = Math.max(0, timer.left - (Date.now() - timer.since));
        }
      }
    },
    resume() {
      if (!paused) {
        return;
      }
      paused = false;
      for (const [id, timer] of timers) {
        arm(id, timer);
      }
    },
    reset() {
      for (const timer of timers.values()) {
        if (timer.handle) {
          clearTimeout(timer.handle);
        }
      }
      timers.clear();
      paused = false;
    },
  };
}

/** The pause between the end of a sentence and the bars it asks for, which also lets the page draw them. */
export const LISTEN_GAP_MS = 250;

export type LessonRunner = {
  subscribe(changed: () => void): () => void;
  getState(): LessonState;
  /** Starts the lesson from its first sentence, read by `voice`. Call it inside the press of a key. */
  start(voice: Voice | null): void;
  pause(): void;
  resume(): void;
  setMuted(muted: boolean): void;
  /** Changes who reads. In the middle of a lesson the sentence being said starts again in the new voice. */
  setVoice(voice: Voice | null): void;
  /** Stops everything, for when the lesson is closed. */
  close(): void;
};

export function createLessonRunner(
  steps: LessonStep[],
  narrator: Narrator,
  stage: Stage,
  clock: Clock = createClock(),
): LessonRunner {
  const sentences = steps.map((step) => step.sentence);
  const idle: LessonState = {
    phase: 'idle',
    program: '',
    sentence: '',
    sentenceNumber: 0,
    sentenceCount: steps.length,
    muted: false,
    silent: null,
    listening: null,
    notice: null,
  };
  let state = idle;
  const listeners = new Set<() => void>();
  /** Goes up each time the lesson starts over or is closed, so work left from before stops. */
  let run = 0;
  /** Goes up each time another voice is chosen. */
  let change = 0;
  /** Another voice is being fetched. No sentence starts until it is here. */
  let changing = false;
  /** The step whose sentence is being said. */
  let current: number | null = null;
  /** Ends a sentence that is timed text. */
  let sentenceTimer: number | null = null;
  let revealTimers: number[] = [];
  /** The requests to play bars that have been answered. */
  let listened = new Set<string>();
  /** What to do once the lesson is neither paused nor waiting for a voice. */
  let waiting: (() => void) | null = null;
  /** How many statements of a step have appeared. A sentence said again keeps what it had drawn. */
  let shown = { at: -1, count: 0 };
  let voice: Voice | null = null;

  function set(patch: Partial<LessonState>) {
    state = { ...state, ...patch };
    listeners.forEach((changed) => changed());
  }

  function dropTimers() {
    if (sentenceTimer !== null) {
      clock.clearTimeout(sentenceTimer);
      sentenceTimer = null;
    }
    revealTimers.forEach((id) => clock.clearTimeout(id));
    revealTimers = [];
  }

  /** Does it now, or once the lesson goes on. */
  function proceed(then: () => void) {
    if (state.phase === 'paused' || changing) {
      waiting = then;
    } else {
      then();
    }
  }

  function goOn() {
    if (waiting && state.phase !== 'paused' && !changing) {
      const then = waiting;
      waiting = null;
      then();
    }
  }

  function say(at: number) {
    const mine = run;
    const step = steps[at];
    current = at;
    dropTimers();
    const ended = () => sentenceEnded(at, mine);
    // The voice starts first, then the page is drawn, so drawing never holds the voice back.
    const spoken = narrator.speak(step.sentence, ended);
    const seconds = (spoken === 'spoken' && narrator.seconds(step.sentence)) || readingSeconds(step.sentence);
    if (spoken !== 'spoken') {
      sentenceTimer = clock.setTimeout(ended, seconds * 1000);
    }
    const times = revealTimes(step.statements);
    const atOnce = times.filter((time) => time === 0).length;
    set({
      sentence: step.sentence,
      sentenceNumber: at + 1,
      silent: spoken === 'spoken' ? null : spoken,
      program: programAt(steps, at, Math.max(atOnce, shownOf(at))),
    });
    times.forEach((time, index) => {
      if (time > 0) {
        revealTimers.push(
          clock.setTimeout(() => {
            if (mine === run && current === at) {
              shown = { at, count: Math.max(shown.count, index + 1) };
              set({ program: programAt(steps, at, shown.count) });
            }
          }, time * seconds * 1000),
        );
      }
    });
    shown = { at, count: Math.max(atOnce, shownOf(at)) };
  }

  function shownOf(at: number) {
    return shown.at === at ? shown.count : 0;
  }

  function showWhole(at: number) {
    shown = { at, count: steps[at].statements.length };
    set({ program: programAt(steps, at, shown.count) });
  }

  function sentenceEnded(at: number, mine: number) {
    if (mine !== run || current !== at) {
      return;
    }
    current = null;
    dropTimers();
    showWhole(at);
    clock.setTimeout(() => void afterSentence(at, mine), LISTEN_GAP_MS);
  }

  async function afterSentence(at: number, mine: number) {
    for (const part of stage.listens()) {
      if (listened.has(part.key)) {
        continue;
      }
      listened.add(part.key);
      // Bars are not started while the lesson is paused.
      await new Promise<void>((resolve) => proceed(resolve));
      if (mine !== run) {
        return;
      }
      set({ listening: { from: part.from, to: part.to } });
      const problem = await stage.listen(part);
      if (mine !== run) {
        return;
      }
      set({ listening: null, notice: problem ?? state.notice });
    }
    proceed(() => {
      if (mine !== run) {
        return;
      }
      if (at + 1 < steps.length) {
        say(at + 1);
      } else {
        set({ phase: 'done' });
      }
    });
  }

  function reset() {
    run += 1;
    change += 1;
    changing = false;
    clock.reset();
    sentenceTimer = null;
    revealTimers = [];
    narrator.cancel();
    stage.stop();
    current = null;
    waiting = null;
    listened = new Set();
    shown = { at: -1, count: 0 };
  }

  /** Fetches the chosen voice, and again if another was chosen meanwhile. False when the lesson has started over since. */
  async function fetchVoice(mine: number) {
    let fetched: Voice | null | undefined;
    while (fetched !== voice) {
      fetched = voice;
      await narrator.load(voice, sentences);
      if (mine !== run) {
        return false;
      }
    }
    return true;
  }

  return {
    subscribe(changed) {
      listeners.add(changed);
      return () => {
        listeners.delete(changed);
      };
    },
    getState: () => state,

    start(chosen) {
      reset();
      voice = chosen;
      const mine = run;
      set({ ...idle, muted: state.muted, phase: 'loading' });
      narrator.unlock();
      void fetchVoice(mine).then((fetched) => {
        if (fetched) {
          set({ phase: 'playing' });
          say(0);
        }
      });
    },

    pause() {
      if (state.phase !== 'playing') {
        return;
      }
      clock.pause();
      narrator.pause();
      stage.pause();
      set({ phase: 'paused' });
    },

    resume() {
      if (state.phase !== 'paused') {
        return;
      }
      set({ phase: 'playing' });
      clock.resume();
      narrator.resume();
      stage.resume();
      goOn();
    },

    setMuted(muted) {
      narrator.setMuted(muted);
      set({ muted });
    },

    setVoice(chosen) {
      if (chosen?.id === voice?.id) {
        return;
      }
      voice = chosen;
      // Before a lesson starts and after it ends there is nothing to say again. One that is starting fetches the voice chosen last.
      if (state.phase === 'idle' || state.phase === 'done' || state.phase === 'loading') {
        return;
      }
      const mine = run;
      const turn = ++change;
      changing = true;
      // The old voice stops at once. What the sentence draws is all shown, and it is said again from its first word.
      narrator.cancel();
      dropTimers();
      const again = current;
      if (again !== null) {
        showWhole(again);
      }
      void narrator.load(voice, sentences).then(() => {
        if (mine !== run || turn !== change) {
          return;
        }
        changing = false;
        if (again !== null && current === again) {
          say(again);
        }
        goOn();
      });
    },

    close() {
      reset();
      set(idle);
    },
  };
}
