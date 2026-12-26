// The Score of a lesson: the tab and sheet music of one of the exercises
// that come with the lessons, drawn and played by the app's own player
// (../player/SheetDisplay.tsx), with keys to play it, slow it down, loop the
// bars the lesson points at and choose an easier level.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { SoftKey } from '../look/SoftKey.tsx';
import { readScore } from '../player/engine.ts';
import type { Sound } from '../player/engine.ts';
import { trackInfos } from '../player/notes.ts';
import { DEFAULT_PRACTICE, heardTempo, nudgeSpeed, SPEED_MAX } from '../player/practice.ts';
import type { Loop, Practice } from '../player/practice.ts';
import { SheetDisplay } from '../player/SheetDisplay.tsx';
import type { Transport } from '../player/SheetDisplay.tsx';
import { findExercise, findLevel } from './exercises.ts';
import type { Exercise } from './exercises.ts';
import { useLessonPage } from './page.ts';
import { barsInWords, numberOf, partsOf, wordsOf } from './parts.ts';
import type { Part } from './parts.ts';
import type { ListenPart } from './runner.ts';
import type { Desk } from './stage.ts';

type ScoreProps = {
  exercise: string;
  /** The Bars and Listen statements the lesson wrote for this tab. */
  parts: unknown;
  level?: string | null;
  /** The name the lesson gave this Score. */
  statementId?: string;
};

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="lesson-card lesson-score" aria-label={title}>
      <h3 className="lesson-card-title">{title}</h3>
      {children}
    </section>
  );
}

export function LessonScore({ exercise, parts, level, statementId }: ScoreProps) {
  const found = findExercise(exercise);
  if (!found.ok) {
    return (
      <Card title="Tab">
        <p className="lesson-problem as-typed" role="alert">
          {found.message}
        </p>
      </Card>
    );
  }
  return (
    <ShownExercise
      key={found.exercise.id}
      exercise={found.exercise}
      parts={partsOf(parts)}
      level={level}
      statementId={statementId ?? 'score'}
    />
  );
}

type ShownProps = { exercise: Exercise; parts: Part[]; level?: string | null; statementId: string };

/** A range of bars a lesson points at, counted from 1 as the lesson writes them. */
type Pointer = { key: string; from: number; to: number; label: string };

function ShownExercise({ exercise, parts, level, statementId }: ShownProps) {
  const asked = findLevel(exercise, level);
  const askedIndex = asked.ok ? asked.index : exercise.levels.length - 1;
  // The lesson sets the level. The learner may choose another, until the lesson sets one again.
  const [chosen, setChosen] = useState<{ asked: number; index: number } | null>(null);
  const levelIndex = chosen && chosen.asked === askedIndex ? chosen.index : askedIndex;
  // The speed and the loop stay when the level changes.
  const [practice, setPractice] = useState<Practice>(DEFAULT_PRACTICE);
  const { busy, listening } = useLessonPage();

  const pointers: Pointer[] = parts
    .filter((part) => part.typeName === 'Bars')
    .map((part, i) => ({
      key: part.statementId ?? String(i),
      from: numberOf(part, 'from'),
      to: numberOf(part, 'to'),
      label: wordsOf(part, 'label'),
    }));
  const listens: ListenPart[] = parts
    .filter((part) => part.typeName === 'Listen')
    .map((part, i) => ({
      key: `${statementId}/${part.statementId ?? i}:${numberOf(part, 'from')}:${numberOf(part, 'to')}`,
      from: numberOf(part, 'from'),
      to: numberOf(part, 'to'),
    }));

  return (
    <Card title={exercise.title}>
      {exercise.levels.length > 1 && (
        <div className="lesson-keys" role="group" aria-label="Level">
          {exercise.levels.map((each, i) => (
            <SoftKey
              key={each.name}
              pressed={i === levelIndex}
              disabled={busy || listening !== null}
              onClick={() => setChosen({ asked: askedIndex, index: i })}
            >
              {i + 1} {each.name}
            </SoftKey>
          ))}
        </div>
      )}
      {!asked.ok && (
        <p className="lesson-problem as-typed" role="alert">
          {asked.message}
        </p>
      )}
      <ShownLevel
        key={levelIndex}
        tex={exercise.levels[levelIndex].tex}
        pointers={pointers}
        listens={listens}
        practice={practice}
        onPractice={setPractice}
      />
    </Card>
  );
}

type LevelProps = {
  tex: string;
  pointers: Pointer[];
  listens: ListenPart[];
  practice: Practice;
  onPractice: (to: (was: Practice) => Practice) => void;
};

/** The slowest speed of a lesson's tab, in percent. A whole number of 10% steps from 100, so the keys lead back to it. */
const SLOWEST = 30;

const sameLoop = (loop: Loop | null, from: number, to: number) => loop?.from === from - 1 && loop.to === to - 1;

/** What the player last said, kept for the lesson, which asks between renders. */
type Heard = { sound: Sound['status']; playing: boolean; listens: ListenPart[]; barCount: number };

/** Those waiting to hear whether the sounds can be played. */
type Waiters = RefObject<((ready: boolean) => void)[]>;

// They are told once the sounds have failed, or are ready with the player standing still.
function settle(now: Heard, waiters: Waiters) {
  if (now.sound === 'failed' || (now.sound === 'ready' && !now.playing)) {
    const waiting = waiters.current;
    waiters.current = [];
    waiting.forEach((tell) => tell(now.sound === 'ready'));
  }
}

/** One level of an exercise: its sheet and the keys that play it. A change of level starts it afresh. */
function ShownLevel({ tex, pointers, listens, practice, onPractice }: LevelProps) {
  const { busy, listening, cursor, showTrack, setDesk } = useLessonPage();
  const score = useMemo(() => {
    try {
      return readScore(new TextEncoder().encode(tex), 'alphatex');
    } catch {
      return null;
    }
  }, [tex]);
  const barCount = score?.masterBars.length ?? 0;
  const [sound, setSound] = useState<Sound>({ status: 'loading', percent: null });
  const [playing, setPlaying] = useState(false);
  const [held, setHeld] = useState(false);
  const [bar, setBar] = useState(0);
  const [choices, setChoices] = useState(0);
  const [tempo, setTempo] = useState(score?.tempo ?? 0);
  const transport = useRef<Transport>(null);
  const now = useRef<Heard>({ sound: 'loading', playing: false, listens, barCount });
  const waiters = useRef<((ready: boolean) => void)[]>([]);

  useEffect(() => {
    now.current.listens = listens;
    now.current.barCount = barCount;
  });

  // The lesson is given this tab to play bars of, and the fretboard its strings.
  useEffect(() => {
    if (!score) {
      return;
    }
    const desk: Desk = {
      listens: () => now.current.listens,
      barCount: () => now.current.barCount,
      ready: () =>
        new Promise((resolve) => {
          waiters.current.push(resolve);
          settle(now.current, waiters);
        }),
      playBars: (range, ended) => {
        setHeld(false);
        const player = transport.current;
        if (player) {
          player.playBars(range, ended);
        } else {
          ended(false);
        }
      },
      stopBars: () => transport.current?.stopBars(),
      pause: () => transport.current?.pause(),
      play: () => {
        setHeld(false);
        transport.current?.play();
      },
    };
    showTrack(trackInfos(score)[0] ?? null);
    setDesk(desk);
    return () => {
      setDesk(null);
      showTrack(null);
      // A tab taken away while it plays would leave its last note lit on the fretboard.
      cursor.report([]);
      const waiting = waiters.current;
      waiters.current = [];
      waiting.forEach((tell) => tell(false));
    };
  }, [score, setDesk, showTrack, cursor]);

  // When the lesson starts to be read, a tab the learner left playing is paused.
  const hasBars = listening !== null;
  useEffect(() => {
    if (busy && !hasBars && now.current.playing) {
      transport.current?.pause();
    }
  }, [busy, hasBars]);

  if (!score) {
    return (
      <p className="lesson-problem" role="alert">
        This exercise could not be read.
      </p>
    );
  }

  const ready = sound.status === 'ready';
  // Bars the lesson has in hand are not moved, looped or played by the learner, also while the lesson is paused in them.
  const locked = busy || hasBars;
  const good = pointers.filter(
    (each) => Number.isInteger(each.from) && Number.isInteger(each.to) && each.from >= 1 && each.from <= each.to && each.to <= barCount,
  );
  const bad = pointers.filter((each) => !good.includes(each));
  const setSpeed = (by: number) => onPractice((was) => ({ ...was, speed: Math.max(SLOWEST, nudgeSpeed(was.speed, by)) }));

  function playOrPause() {
    setHeld(false);
    if (playing) {
      transport.current?.pause();
    } else {
      transport.current?.play();
    }
  }

  function goTo(to: number) {
    setBar(to);
    setChoices((was) => was + 1);
    transport.current?.seekBar(to);
  }

  function toggleLoop(from: number, to: number) {
    const on = sameLoop(practice.loop, from, to);
    onPractice((was) => ({ ...was, loop: on ? null : { from: from - 1, to: to - 1 } }));
    if (!on) {
      setBar(from - 1);
    }
  }

  return (
    <>
      {bad.map((each) => (
        <p key={each.key} className="lesson-problem as-typed" role="alert">
          The lesson pointed at {barsInWords(each.from, each.to)}: this exercise only has bars 1 to {barCount}.
        </p>
      ))}
      <div className="lesson-sheet">
        <SheetDisplay
          ref={transport}
          score={score}
          trackIndex={0}
          bar={bar}
          autoScroll={false}
          choices={choices}
          onPickBar={(picked) => !locked && goTo(picked)}
          practice={practice}
          loop={practice.loop}
          pointed={good.map((each) => ({ from: each.from - 1, to: each.to - 1 }))}
          events={{
            onSound(next) {
              now.current.sound = next.status;
              setSound(next);
              settle(now.current, waiters);
              // Bars the lesson is waiting for are given up, or it would wait for good.
              if (next.status === 'failed') {
                transport.current?.stopBars();
              }
            },
            onPlaying(moving) {
              now.current.playing = moving;
              setPlaying(moving);
              settle(now.current, waiters);
              if (!moving) {
                cursor.report([]);
              }
            },
            onPosition: (at) => setBar(at),
            onTimes: () => {},
            onHeld() {
              setHeld(true);
              transport.current?.stopBars();
            },
            onTempo: setTempo,
            onCountIn: () => {},
            // Lit only while the tab is heard. Standing still, the cursor would cover the shapes the lesson draws.
            onCursor: (notes) => cursor.report(now.current.playing ? notes : []),
          }}
          hidden={false}
        />
      </div>
      <p className="lesson-score-status quiet" role="status">
        {sound.status === 'loading' && `Loading sounds${sound.percent === null ? '' : ` ${sound.percent}%`}. `}
        {sound.status === 'failed' && 'The sounds did not load. '}
        {held && 'The browser is holding the sound back. Press Play again. '}
        {busy && listening && `The lesson is playing ${barsInWords(listening.from, listening.to)}. `}
        {ready && !(busy && hasBars) && !held && `Bar ${bar + 1} of ${barCount}. `}
      </p>
      <div className="lesson-score-keys">
        <div className="lesson-keys" role="group" aria-label="Play the tab">
          <SoftKey disabled={!ready || locked} onClick={playOrPause}>
            {playing && !hasBars ? 'Pause' : 'Play'}
          </SoftKey>
          <SoftKey label="Go back to the start" disabled={!ready || locked} onClick={() => goTo(practice.loop?.from ?? 0)}>
            To start
          </SoftKey>
          {sound.status === 'failed' && (
            <SoftKey label="Load the sounds again" onClick={() => transport.current?.loadSound()}>
              Try again
            </SoftKey>
          )}
        </div>
        <div className="lesson-keys" role="group" aria-label="Speed">
          <SoftKey label="Slower by 10 percent" disabled={practice.speed <= SLOWEST} onClick={() => setSpeed(-10)}>
            -10%
          </SoftKey>
          <SoftKey label="Faster by 10 percent" disabled={practice.speed >= SPEED_MAX} onClick={() => setSpeed(10)}>
            +10%
          </SoftKey>
          <p className="lesson-speed" aria-live="polite">
            Speed {practice.speed}%{tempo > 0 && `, ${heardTempo(tempo, practice.speed)} BPM`}
          </p>
        </div>
      </div>
      {good.length > 0 && (
        <ul className="lesson-pointers" aria-label="Bars the lesson points at">
          {good.map((each) => (
            <li key={each.key}>
              <span className="as-typed">
                {barsInWords(each.from, each.to).replace(/^b/, 'B')}
                {each.label && `: ${each.label}`}
              </span>
              <SoftKey
                label={`Loop ${barsInWords(each.from, each.to)}`}
                pressed={sameLoop(practice.loop, each.from, each.to)}
                disabled={locked}
                onClick={() => toggleLoop(each.from, each.to)}
              >
                Loop
              </SoftKey>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
