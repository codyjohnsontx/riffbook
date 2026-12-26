// The Fretboard of a lesson: the app's own neck (../player/Fretboard.tsx)
// with the scales, chords and notes the lesson names drawn on it. While the
// lesson's tab plays, the notes under its cursor light up here.
import { useMemo } from 'react';
import { FretboardNeck, tuningOf } from '../player/Fretboard.tsx';
import { lessonNeck } from './neck.ts';
import type { NeckLegend } from './neck.ts';
import { useLessonPage } from './page.ts';
import { partsOf } from './parts.ts';

/** The sign of a line of the key, drawn as it is on the neck. */
function Sign({ sign }: { sign: NeckLegend['sign'] }) {
  if (sign === 'ring') {
    return <span className="lesson-sign fretboard-ring" />;
  }
  if (sign === 'muted') {
    return <span className="lesson-sign fretboard-dot muted">X</span>;
  }
  return <span className={`lesson-sign fretboard-dot${sign === 'dot' ? '' : ` ${sign}`}`} />;
}

export function LessonFretboard({ shows, title }: { shows: unknown; title?: string }) {
  const { cursor, track } = useLessonPage();
  const neck = useMemo(() => lessonNeck(tuningOf(track), partsOf(shows)), [track, shows]);

  return (
    <section className="lesson-card lesson-board" aria-label={title || 'Fretboard'}>
      <h3 className="lesson-card-title">{title || 'Fretboard'}</h3>
      <FretboardNeck track={track} cursor={cursor} drawing={neck.drawing}>
        {neck.problems.map((problem) => (
          <p key={problem} className="fretboard-said as-typed" role="alert">
            {problem}
          </p>
        ))}
        {/* The key is for the eye. A screen reader gets the shapes in words. */}
        <ul className="lesson-legend as-typed" aria-hidden="true">
          {neck.legend.map((line, i) => (
            <li key={i}>
              <Sign sign={line.sign} />
              {line.text}
            </li>
          ))}
        </ul>
        {neck.words && <p className="unseen">{neck.words}</p>}
      </FretboardNeck>
    </section>
  );
}
