// The fretboard display: the neck of the shown track, with the notes under
// the player's cursor lit on it, and a chord or scale drawn on it by name.
import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { Field } from '../look/Field.tsx';
import { SoftKey } from '../look/SoftKey.tsx';
import { pitchClassName } from '../theory/pitch.ts';
import { namedShape, shapeInWords } from '../theory/shapes.ts';
import type { CursorNotes } from './cursorNotes.ts';
import type { NoteMark, TrackInfo } from './notes.ts';
import { stringColour } from './strings.ts';
import './fretboard.css';

/** The neck is drawn at least this far up, so it reads as a neck even for a tab that stays near the nut. */
const LEAST_FRETS = 12;

/**
 * And no further than this, which is more frets than any guitar has. A damaged file can give a note
 * a fret in the millions, and a neck drawn that far would stop the page.
 */
const MOST_FRETS = 36;

/** The frets with one inlay dot, and those with two. */
const INLAYS = new Set([3, 5, 7, 9, 15, 17, 19, 21]);
const DOUBLE_INLAYS = new Set([12, 24]);

/** The notes under the cursor in words: "string 6 open E, string 5 fret 2 B". */
export function cursorInWords(notes: NoteMark[], tuning: number[], flats: boolean) {
  if (notes.length === 0) {
    return 'no notes';
  }
  return notes
    .toReversed()
    .map((note) => {
      if (note.dead) {
        return `string ${note.string} muted`;
      }
      const where = note.fret === 0 ? 'open' : `fret ${note.fret}`;
      const name = pitchClassName(tuning[note.string - 1] + note.fret, flats);
      return `string ${note.string} ${where} ${name}${note.tied ? ' held' : ''}`;
    })
    .join(', ');
}

/** Scrolls the neck sideways, if it is wider than its window, so that the lit places are in it. */
function keepInView(neck: HTMLElement, lit: HTMLElement[]) {
  if (lit.length === 0 || neck.scrollWidth <= neck.clientWidth) {
    return;
  }
  const names = neck.querySelector<HTMLElement>('.fretboard-string')?.offsetWidth ?? 0;
  const left = Math.min(...lit.map((each) => each.offsetLeft));
  const right = Math.max(...lit.map((each) => each.offsetLeft + each.offsetWidth));
  if (left - names < neck.scrollLeft || right > neck.scrollLeft + neck.clientWidth) {
    // A fret of room before the lowest lit place, so the hand's position can be seen. Lit places too far
    // apart for that give up as much of the room as the highest needs, and the lowest is never given up.
    const withRoom = left - names - lit[0].offsetWidth;
    neck.scrollLeft = Math.max(0, Math.min(left - names, Math.max(withRoom, right - neck.clientWidth)));
  }
}

type FretboardProps = {
  track: TrackInfo;
  /** Where the player says which notes are under its cursor. */
  cursor: CursorNotes;
};

/**
 * The fretboard display: one row for each string of the track, highest at
 * the top as in tab, and one column for each fret from the open strings up.
 * The notes under the player's cursor are lit in the colour of their string.
 * They are switched on and off straight on the page when the player reports
 * them, without the screen being drawn again, so they change in the frame
 * the cursor moves. A chord or scale typed by name is drawn under them.
 */
export function Fretboard({ track, cursor }: FretboardProps) {
  const neck = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLSpanElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  const [typed, setTyped] = useState('');
  /** The name whose shape is asked for, or nothing. */
  const [asked, setAsked] = useState('');

  const { strings, capo } = track;
  // The frets of a tab are counted from the capo, so the capo is where each string starts.
  const tuning = useMemo(() => strings.map((string) => string.midi + capo), [strings, capo]);
  const shape = useMemo(() => (asked ? namedShape(tuning, asked) : null), [tuning, asked]);
  const drawn = shape?.ok ? shape : null;
  const flats = drawn?.flats ?? false;
  const lastFret = Math.min(
    MOST_FRETS,
    Math.max(LEAST_FRETS, track.highestFret, ...(drawn?.notes.map((note) => note.fret) ?? [])),
  );
  const frets = Array.from({ length: lastFret }, (_, i) => i + 1);

  useLayoutEffect(() => {
    let lit: HTMLElement[] = [];
    // Changes with every report, so a note struck again shows its strike again.
    let again = false;
    const stop = cursor.listen((notes) => {
      const view = neck.current;
      if (!view) {
        return;
      }
      for (const each of lit) {
        each.className = 'fretboard-lit';
      }
      again = !again;
      lit = [];
      for (const note of notes) {
        const place = view.querySelector<HTMLElement>(`[data-place="${note.string}:${note.fret}"]`);
        if (place) {
          place.className = `fretboard-lit on${again ? ' again' : ''}${note.dead ? ' dead' : ''}${note.tied ? ' tied' : ''}`;
          lit.push(place);
        }
      }
      if (words.current) {
        words.current.textContent = cursorInWords(notes, tuning, flats);
      }
      keepInView(view, lit);
    });
    return () => {
      stop();
      for (const each of lit) {
        each.className = 'fretboard-lit';
      }
    };
  }, [cursor, tuning, flats, lastFret]);

  if (strings.length === 0) {
    return (
      <section className="fretboard" aria-label="Fretboard">
        <p className="fretboard-words quiet">This track has no tab, so there is no fretboard to show.</p>
      </section>
    );
  }

  function show(event: FormEvent) {
    event.preventDefault();
    setAsked(typed.trim());
  }

  function clear() {
    setTyped('');
    setAsked('');
    // Clear goes dim once there is nothing to clear, which would leave the keyboard with no place.
    field.current?.focus();
  }

  return (
    <section className="fretboard" aria-label="Fretboard">
      {/* Not read out as it changes, which is on every note. It is there to be read when wanted. */}
      <p className="unseen">
        At the cursor: <span ref={words}>no notes</span>
      </p>
      <div className="fretboard-layout">
        {/* The drawing is for the eye. A screen reader gets the same in words: the line above, and the shape's beside it. */}
        <div
          className="fretboard-neck"
          aria-hidden="true"
          ref={neck}
          style={{ '--strings': strings.length, '--frets': lastFret } as CSSProperties}
        >
          {strings.map((string) => (
            <Fragment key={string.number}>
              <span className="fretboard-string" style={{ gridRow: string.number, ...stringColour(string.number) }}>
                {string.number} <span className="as-typed">{string.note}</span>
              </span>
              <span className="fretboard-wire" style={{ gridRow: string.number, ...stringColour(string.number) }} />
            </Fragment>
          ))}
          <span className="fretboard-nut" />
          <span className="fretboard-number" style={{ gridColumn: 2 }}>
            0
          </span>
          {frets.map((fret) => (
            <Fragment key={fret}>
              <span className="fretboard-fret" style={{ gridColumn: fret + 2 }}>
                {(INLAYS.has(fret) || DOUBLE_INLAYS.has(fret)) && <span className="fretboard-inlay" />}
                {DOUBLE_INLAYS.has(fret) && <span className="fretboard-inlay" />}
              </span>
              <span className="fretboard-number" style={{ gridColumn: fret + 2 }}>
                {fret}
              </span>
            </Fragment>
          ))}
          {drawn?.muted.map((string) => (
            <span key={`x${string}`} className="fretboard-dot muted" style={{ gridRow: string, gridColumn: 2 }}>
              X
            </span>
          ))}
          {drawn?.notes.map((note) => (
            <span
              key={`${note.string}:${note.fret}`}
              className={`fretboard-dot as-typed${note.isRoot ? ' root' : ''}`}
              style={{ gridRow: note.string, gridColumn: note.fret + 2 }}
            >
              {note.name}
            </span>
          ))}
          {/* One for each place on the neck, out of sight until the player's cursor is on a note there. */}
          {strings.flatMap((string) =>
            [0, ...frets].map((fret) => (
              <span
                key={`${string.number}:${fret}`}
                className="fretboard-lit"
                data-place={`${string.number}:${fret}`}
                data-name={pitchClassName(tuning[string.number - 1] + fret, flats)}
                style={{ gridRow: string.number, gridColumn: fret + 2, ...stringColour(string.number) }}
              />
            )),
          )}
        </div>
        <div className="fretboard-foot">
          <form className="fretboard-shape" onSubmit={show}>
            <label className="quiet" htmlFor={fieldId}>
              Shape
            </label>
            <Field
              ref={field}
              id={fieldId}
              value={typed}
              onChange={setTyped}
              placeholder="Am, or A blues at fret 5"
              maxLength={60}
            />
            <SoftKey label="Show the shape">Show</SoftKey>
            <SoftKey label="Clear the shape" disabled={!asked && !typed} onClick={clear}>
              Clear
            </SoftKey>
          </form>
          {shape && !shape.ok && (
            <p className="fretboard-said as-typed" role="alert">
              {shape.message}
            </p>
          )}
          {drawn && (
            <p className="fretboard-said" role="status">
              <span className="as-typed" aria-hidden="true">
                {drawn.title}.
              </span>{' '}
              <span className="quiet" aria-hidden="true">
                {drawn.kind === 'scale' ? 'Square: the root.' : 'Square: the root. X: not played.'}
              </span>
              <span className="unseen">{shapeInWords(drawn, strings.length)}</span>
            </p>
          )}
          {capo > 0 && <p className="fretboard-said quiet">Capo on fret {capo}. Frets are counted from it.</p>}
        </div>
      </div>
    </section>
  );
}
