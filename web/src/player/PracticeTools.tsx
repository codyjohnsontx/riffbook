// The practice tools under the transport: speed, loop, metronome, count-in,
// and mute and solo for each track. They only show the settings and ask for
// changes; the screen keeps them and the player (engine.ts) acts on them.
import { useState } from 'react';
import { Knob } from '../look/Knob.tsx';
import { LitButton } from '../look/LitButton.tsx';
import type { TrackInfo } from './notes.ts';
import { heardTempo, nudgeSpeed, SPEED_MAX, SPEED_MIN, SPEED_STEP, switched } from './practice.ts';
import type { Practice } from './practice.ts';
import type { ChangePractice } from './usePractice.ts';
import './practice.css';

type PracticeToolsProps = {
  practice: Practice;
  onChange: ChangePractice;
  tracks: TrackInfo[];
  /** The tab's own tempo where the player is, in beats a minute. */
  tempo: number;
  /** The two ends of a loop are being chosen in the sheet. */
  choosingLoop: boolean;
  /** Starts choosing the two ends of a loop, or gives it up. */
  onSetLoop: () => void;
  onClearLoop: () => void;
  /** Whether the sheet keeps the bar being played in view. It is not a practice setting, and is not kept for the tab. */
  autoScroll: boolean;
  onAutoScroll: (on: boolean) => void;
};

/** The loop in words, for a screen reader, and in digits for the small window. */
function loopReading(loop: Practice['loop']) {
  if (!loop) {
    return { words: 'No loop', digits: '--' };
  }
  if (loop.from === loop.to) {
    return { words: `Loop: bar ${loop.from + 1}`, digits: String(loop.from + 1) };
  }
  return { words: `Loop: bars ${loop.from + 1} to ${loop.to + 1}`, digits: `${loop.from + 1}-${loop.to + 1}` };
}

/**
 * The tools, with a Practice key of their own. The styles (practice.css) show
 * the key only beside the library in a window that is narrow or low, a
 * tablet's or a small laptop's for one: the tools would take the room of the
 * tab there, so they are put away until the key is lit. In every other
 * window the key is not shown and the tools always are. On a phone the
 * screen has its own Practice key, and brings these tools in only while that
 * one is lit.
 */
export function PracticeTools(props: PracticeToolsProps) {
  const [open, setOpen] = useState(false);

  return (
    <div className={open ? 'practice-fold open' : 'practice-fold'} role="group" aria-label="Practice tools">
      <LitButton pressed={open} onClick={() => setOpen(!open)}>
        Practice
      </LitButton>
      <Tools {...props} />
    </div>
  );
}

function Tools({
  practice,
  onChange,
  tracks,
  tempo,
  choosingLoop,
  onSetLoop,
  onClearLoop,
  autoScroll,
  onAutoScroll,
}: PracticeToolsProps) {
  const { speed, loop } = practice;
  const setSpeed = (to: (was: number) => number) => onChange((was) => ({ ...was, speed: to(was.speed) }));
  const reading = loopReading(loop);

  return (
    <div className="practice">
      <Knob
        name="Speed %"
        value={speed}
        min={SPEED_MIN}
        max={SPEED_MAX}
        step={SPEED_STEP}
        onChange={(next) => setSpeed(() => next)}
      />
      <div className="practice-rows">
        <div className="practice-row">
          <div className="practice-row" role="group" aria-label="Speed">
            <div className="key-group">
              <LitButton disabled={speed <= SPEED_MIN} onClick={() => setSpeed((was) => nudgeSpeed(was, -10))}>
                -10%
              </LitButton>
              <LitButton disabled={speed >= SPEED_MAX} onClick={() => setSpeed((was) => nudgeSpeed(was, 10))}>
                +10%
              </LitButton>
              <LitButton disabled={speed === 100} onClick={() => setSpeed(() => 100)}>
                100%
              </LitButton>
            </div>
            <p className="practice-reading">
              <span className="readout">{heardTempo(tempo, speed)}</span>{' '}
              <span className="practice-legend">
                BPM
                <br />
                pitch kept
              </span>
            </p>
          </div>
          <LitButton pressed={autoScroll} onClick={() => onAutoScroll(!autoScroll)}>
            Auto-scroll
          </LitButton>
        </div>

        <div className="practice-row">
          <div className="practice-row" role="group" aria-label="Loop">
            <div className="key-group">
              <LitButton pressed={choosingLoop} onClick={onSetLoop}>
                Set loop
              </LitButton>
              <LitButton disabled={!loop && !choosingLoop} onClick={onClearLoop}>
                Clear
              </LitButton>
            </div>
            {/* Read out when the loop changes. The digits are for the eye. */}
            <p className="practice-reading" aria-live="polite">
              <span className="unseen">{reading.words}</span>
              <span className="readout" aria-hidden="true">
                {reading.digits}
              </span>
              <span className="practice-legend" aria-hidden="true">
                Loop
                <br />
                bars
              </span>
            </p>
          </div>
          <div className="key-group" role="group" aria-label="Clicks">
            <LitButton pressed={practice.metronome} onClick={() => onChange((was) => ({ ...was, metronome: !was.metronome }))}>
              Metronome
            </LitButton>
            <LitButton pressed={practice.countIn} onClick={() => onChange((was) => ({ ...was, countIn: !was.countIn }))}>
              Count-in
            </LitButton>
          </div>
        </div>
      </div>

      <ul className="practice-tracks" aria-label="Tracks">
        {tracks.map((track) => (
          <li key={track.index}>
            <span className="practice-track">{track.name}</span>
            <LitButton
              pressed={practice.muted.includes(track.index)}
              onClick={() => onChange((was) => ({ ...was, muted: switched(was.muted, track.index) }))}
            >
              Mute <span className="unseen">{track.name}</span>
            </LitButton>
            <LitButton
              pressed={practice.soloed.includes(track.index)}
              onClick={() => onChange((was) => ({ ...was, soloed: switched(was.soloed, track.index) }))}
            >
              Solo <span className="unseen">{track.name}</span>
            </LitButton>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * A beat of the count-in, in large digits over the tab. The clicks are heard,
 * so a screen reader is not made to read the numbers out over them.
 */
export function CountIn({ beat }: { beat: number }) {
  return (
    <p className="count-in" role="timer" aria-label="Count-in">
      {beat}
    </p>
  );
}
