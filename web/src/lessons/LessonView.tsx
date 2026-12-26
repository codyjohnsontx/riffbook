// The page of one lesson. This module and everything it imports (OpenUI and
// alphaTab among it) is loaded when a lesson opens, not with the app.
//
// The lesson's text is read into sentences and the statements under them
// (lessonText.ts). The reader (runner.ts) says one sentence at a time and
// lets the statements of that sentence appear. What has appeared so far is
// handed to OpenUI's Renderer, which draws it with the parts in library.tsx.
// This page never decides what a lesson shows.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { GlassDisplay } from '../look/GlassDisplay.tsx';
import { LitButton } from '../look/LitButton.tsx';
import { Selector } from '../look/Selector.tsx';
import { SoftKey } from '../look/SoftKey.tsx';
import { createCursorNotes } from '../player/cursorNotes.ts';
import { prefersReducedMotion } from '../player/engine.ts';
import type { TrackInfo } from '../player/notes.ts';
import '../player/player.css';
import '../player/practice.css';
import { loadLesson } from './catalog.ts';
import type { LessonEntry } from './catalog.ts';
import type { LessonStep } from './lessonText.ts';
import { library, PART_NAMES } from './library.tsx';
import { Renderer } from './openui.ts';
import type { OpenUIError } from './openui.ts';
import { LessonPageContext, STANDARD_TRACK } from './page.ts';
import type { LessonPage } from './page.ts';
import { createLessonRunner } from './runner.ts';
import type { LessonState } from './runner.ts';
import { createLessonStage } from './stage.ts';
import { chosenVoice, createNarrator, keepChosenVoice, loadVoices } from './voice.ts';
import type { Narrator, Voice } from './voice.ts';
import './lessons.css';

type Load = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; steps: LessonStep[] };

type LessonViewProps = {
  entry: LessonEntry;
  /** What reads the sentences aloud. Left out, it is the one that plays the recordings in public/voices. */
  narrator?: () => Narrator;
};

/** The open lesson: its name, the window it is drawn in and the keys that read it, or a message when it cannot be loaded. */
export function LessonView({ entry, narrator = createNarrator }: LessonViewProps) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    loadLesson(entry, controller.signal).then(
      (steps) => setLoad({ status: 'ready', steps }),
      () => {
        if (!controller.signal.aborted) {
          setLoad({ status: 'failed' });
        }
      },
    );
    return () => controller.abort();
  }, [entry, attempt]);

  const head = (
    <header className="tab-head">
      <h2 className="tab-title">{entry.title}</h2>
      <p>{entry.kind} lesson</p>
    </header>
  );

  if (load.status === 'ready') {
    return <OpenLesson entry={entry} steps={load.steps} head={head} makeNarrator={narrator} />;
  }
  return (
    <>
      <div className="tab-top">{head}</div>
      <GlassDisplay>
        {load.status === 'loading' ? (
          <p className="quiet">Opening the lesson.</p>
        ) : (
          <div className="lesson-note">
            <p role="alert">Riffbook could not load this lesson. The rest of Riffbook still works.</p>
            <SoftKey
              onClick={() => {
                setLoad({ status: 'loading' });
                setAttempt(attempt + 1);
              }}
            >
              Try again
            </SoftKey>
          </div>
        )}
      </GlassDisplay>
    </>
  );
}

/** What OpenUI says about a statement it could not draw, in the app's own words. Its long dashes become colons. */
function inWords(error: OpenUIError) {
  if (error.code === 'unknown-component' && error.component) {
    return `"${error.component}" is not a part a lesson can use. The parts are: ${PART_NAMES.join(', ')}.`;
  }
  return error.message.replace(/\s*\u2014\s*/g, ': ');
}

/** What the title line of the window says: why a sentence is silent, that the lesson is paused or over, and what could not be played. */
function notes(state: LessonState, voices: Voice[] | null) {
  const said: string[] = [];
  if (state.phase === 'loading') {
    said.push('Loading the voice.');
  }
  if (state.phase === 'paused') {
    said.push('Paused.');
  }
  if (state.phase === 'done') {
    said.push('The lesson has finished. The keys of the tab still work.');
  }
  const reading = state.phase === 'playing' || state.phase === 'paused';
  if (reading && state.silent === 'blocked') {
    said.push('The browser did not allow sound, so this sentence is shown as timed text.');
  } else if (voices?.length === 0 && state.phase !== 'done') {
    said.push('No voice is installed, so each sentence is shown as timed text.');
  } else if (reading && state.silent === 'missing') {
    said.push('This sentence has no recording, so it is shown as timed text.');
  } else if (reading && state.muted) {
    said.push('Voice muted. The sentences keep their timing.');
  }
  if (state.notice) {
    said.push(state.notice);
  }
  return said.join(' ');
}

type OpenLessonProps = { entry: LessonEntry; steps: LessonStep[]; head: ReactNode; makeNarrator: () => Narrator };

function OpenLesson({ entry, steps, head, makeNarrator }: OpenLessonProps) {
  // Made once for the lesson: the voice, the reader, and what joins the reader to the tab on the page.
  const [made] = useState(() => {
    const narrator = makeNarrator();
    const { stage, setDesk } = createLessonStage();
    return { narrator, setDesk, runner: createLessonRunner(steps, narrator, stage), cursor: createCursorNotes() };
  });
  const { runner, narrator } = made;
  const state = useSyncExternalStore(runner.subscribe, runner.getState);
  useEffect(
    () => () => {
      runner.close();
      narrator.close();
    },
    [runner, narrator],
  );

  /** The voices that are installed. Null until that is known. */
  const [voices, setVoices] = useState<Voice[] | null>(null);
  const [voice, setVoice] = useState<Voice | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void loadVoices(controller.signal).then((list) => {
      if (!controller.signal.aborted) {
        setVoices(list);
        setVoice(chosenVoice(list));
      }
    });
    return () => controller.abort();
  }, []);

  const [track, setTrack] = useState<TrackInfo>(STANDARD_TRACK);
  const showTrack = useCallback((shown: TrackInfo | null) => setTrack(shown ?? STANDARD_TRACK), []);
  const busy = state.phase === 'playing' || state.phase === 'loading';
  const page = useMemo<LessonPage>(
    () => ({ cursor: made.cursor, track, showTrack, setDesk: made.setDesk, busy, listening: state.listening }),
    [made, track, showTrack, busy, state.listening],
  );

  const [errors, setErrors] = useState<OpenUIError[]>([]);
  const onError = useCallback((all: OpenUIError[]) => setErrors(all.filter((each) => each.severity !== 'warning')), []);

  // A part that has just appeared is brought into view, and so is the fretboard when the lesson plays some
  // bars, and the tab when the lesson points at some of its bars.
  const scroller = useRef<HTMLDivElement>(null);
  const caption = useRef<HTMLDivElement>(null);
  const cards = useRef(0);
  const pointers = useRef(0);
  const listening = state.listening !== null;
  useLayoutEffect(() => {
    const view = scroller.current;
    if (!view) {
      return;
    }
    const all = view.querySelectorAll<HTMLElement>('.lesson-card');
    const pointed = view.querySelectorAll<HTMLElement>('.lesson-pointers li');
    const behavior = prefersReducedMotion() ? 'auto' : 'smooth';
    if (listening) {
      const board = view.querySelector<HTMLElement>('.lesson-board') ?? all[0];
      if (board) {
        // The board's name stays in view with it only where the whole neck still fits under the sentence.
        const covered = caption.current?.offsetHeight ?? 0;
        const from = board.getBoundingClientRect();
        const neck = board.querySelector('.fretboard-neck')?.getBoundingClientRect();
        const top = neck && neck.bottom - from.top > view.clientHeight - covered ? neck.top : from.top;
        view.scrollTo?.({ top: view.scrollTop + top - view.getBoundingClientRect().top - covered, behavior });
      }
    } else if (all.length > cards.current) {
      all[all.length - 1].scrollIntoView?.({ block: 'nearest', behavior });
    } else if (pointed.length > pointers.current) {
      // The bars pointed at last are the last ones marked on the sheet. Before the sheet is drawn, its part is shown.
      const marks = view.querySelectorAll<HTMLElement>('.sheet-pointed');
      const shown = marks[marks.length - 1] ?? pointed[0].closest<HTMLElement>('.lesson-card');
      shown?.scrollIntoView?.({ block: 'nearest', behavior });
    }
    cards.current = all.length;
    pointers.current = pointed.length;
  }, [state.program, listening]);

  function start() {
    setErrors([]);
    runner.start(voice);
  }

  function mainKey() {
    if (state.phase === 'playing') {
      runner.pause();
    } else if (state.phase === 'paused') {
      runner.resume();
    } else {
      start();
    }
  }

  function chooseVoice(id: string) {
    const next = voices?.find((each) => each.id === id);
    if (next) {
      setVoice(next);
      keepChosenVoice(next);
      runner.setVoice(next);
    }
  }

  const mainLabel =
    state.phase === 'playing'
      ? 'Pause'
      : state.phase === 'paused'
        ? 'Resume'
        : state.phase === 'done'
          ? 'Start again'
          : 'Start';
  const started = state.phase !== 'idle' && state.phase !== 'loading';
  // The recording is heard, so a screen reader does not say the sentence over it.
  const heard = state.silent === null && !state.muted;
  const said = notes(state, voices);

  return (
    <LessonPageContext.Provider value={page}>
      <div className="tab-top">
        {head}
        {voices !== null && voices.length > 0 && voice && (
          <Selector
            name="Voice"
            value={voice.id}
            options={voices.map((each) => ({
              value: each.id,
              label: each.accent ? `${each.name}, ${each.accent}` : each.name,
            }))}
            onChange={chooseVoice}
          />
        )}
      </div>
      <GlassDisplay
        className="lesson-window"
        status={
          <>
            <span className="lesson-said quiet as-typed" role="status">
              {said}
            </span>
            <span className="lesson-count">
              {state.sentenceNumber > 0 ? `Sentence ${state.sentenceNumber} of ${state.sentenceCount}` : `${state.sentenceCount} sentences`}
            </span>
          </>
        }
      >
        <div className="lesson-scroll" ref={scroller}>
          <div className={state.phase === 'done' ? 'lesson-caption over' : 'lesson-caption'} ref={caption}>
            {state.sentence ? (
              <p className="lesson-sentence as-typed" aria-live={heard ? 'off' : 'polite'}>
                {state.sentence}
              </p>
            ) : (
              <p className="lesson-sentence as-typed quiet">
                {entry.blurb} Press Start. Each sentence is read out and shown here, and the fretboard, tab and sheet
                music appear with the sentence they belong to.
              </p>
            )}
          </div>
          <Renderer
            response={state.program || null}
            library={library}
            isStreaming={state.phase !== 'done'}
            onError={onError}
          />
          {errors.length > 0 && (
            <section className="lesson-card lesson-problems" role="alert" aria-label="Problems in the lesson">
              <h3 className="lesson-card-title">The lesson asks for something Riffbook does not have</h3>
              <ul className="as-typed">
                {errors.map((error, i) => (
                  <li key={i}>
                    {error.statementId && <code>{error.statementId}</code>} {inWords(error)}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </GlassDisplay>
      <div className="player-keys lesson-transport">
        <div className="key-group" role="group" aria-label="Lesson">
          <LitButton disabled={state.phase === 'loading' || voices === null} onClick={mainKey}>
            {mainLabel}
          </LitButton>
          <LitButton disabled={!started} onClick={start}>
            Restart
          </LitButton>
          <LitButton pressed={state.muted} onClick={() => runner.setMuted(!state.muted)}>
            Mute
          </LitButton>
        </div>
      </div>
    </LessonPageContext.Provider>
  );
}
