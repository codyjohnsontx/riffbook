// The fretboard display: the neck of the shown track, with the notes under
// the player's cursor lit on it, and a chord or scale drawn on it by name.
// A lesson draws its own shapes on the same neck (see ../lessons).
import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, FormEvent, ReactNode } from 'react';
import { Field } from '../look/Field.tsx';
import { SoftKey } from '../look/SoftKey.tsx';
import { pitchClassName } from '../theory/pitch.ts';
import type { Place } from '../theory/pitch.ts';
import { namedShape, shapeInWords } from '../theory/shapes.ts';
import type { ShapeNote } from '../theory/shapes.ts';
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

/** One note of what is drawn on the neck. */
export type NeckNote = ShapeNote & {
  /**
   * How the note is drawn when two shapes share the neck: a diamond for a note of the second
   * shape, and `both` for a place the two have in common, which keeps the dot of the first and
   * gets a small diamond beside it. Left out, it is the dot of a single shape.
   */
  sign?: 'diamond' | 'both';
};

/** What is drawn on the neck under the lit notes: one note for a place. */
export type NeckDrawing = {
  notes: NeckNote[];
  /** The strings a chord does not play, highest first. */
  muted: number[];
  /** The places with a ring round them. */
  rings?: Place[];
  /** Whether the notes are spelled with flats. */
  flats: boolean;
};

/** The frets of a tab are counted from the capo, so the capo is where each string starts. */
export function tuningOf(track: TrackInfo) {
  return track.strings.map((string) => string.midi + track.capo);
}

type NeckProps = {
  track: TrackInfo;
  /** Where the player says which notes are under its cursor. */
  cursor: CursorNotes;
  drawing: NeckDrawing | null;
  /** What is shown under the neck, or beside it in a wide window. */
  children: ReactNode;
};

/**
 * The neck: one row for each string of the track, highest at the top as in
 * tab, and one column for each fret from the open strings up. The notes
 * under the player's cursor are lit in the colour of their string. They are
 * switched on and off straight on the page when the player reports them,
 * without the screen being drawn again, so they change in the frame the
 * cursor moves. What `drawing` holds is drawn under them.
 */
export function FretboardNeck({ track, cursor, drawing, children }: NeckProps) {
  const neck = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLSpanElement>(null);
  const { strings } = track;
  const tuning = useMemo(() => tuningOf(track), [track]);
  const flats = drawing?.flats ?? false;
  const lastFret = Math.min(
    MOST_FRETS,
    Math.max(LEAST_FRETS, track.highestFret, ...(drawing?.notes.map((note) => note.fret) ?? [])),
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

  // A shape drawn further up the neck than the window shows is brought into view.
  useLayoutEffect(() => {
    const view = neck.current;
    if (view && drawing) {
      keepInView(view, [...view.querySelectorAll<HTMLElement>('.fretboard-dot:not(.muted)')]);
    }
  }, [drawing]);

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
          {drawing?.muted.map((string) => (
            <span key={`x${string}`} className="fretboard-dot muted" style={{ gridRow: string, gridColumn: 2 }}>
              X
            </span>
          ))}
          {drawing?.notes.map((note) => (
            <span
              key={`${note.string}:${note.fret}`}
              className={`fretboard-dot as-typed${note.isRoot ? ' root' : ''}${note.sign ? ` ${note.sign}` : ''}`}
              style={{ gridRow: note.string, gridColumn: note.fret + 2 }}
            >
              {note.name}
            </span>
          ))}
          {drawing?.rings?.map((place) => (
            <span
              key={`ring${place.string}:${place.fret}`}
              className="fretboard-ring"
              style={{ gridRow: place.string, gridColumn: place.fret + 2 }}
            />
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
        <div className="fretboard-foot">{children}</div>
      </div>
    </section>
  );
}

type FretboardProps = {
  track: TrackInfo;
  /** Where the player says which notes are under its cursor. */
  cursor: CursorNotes;
};

/**
 * The fretboard display of the playing screen: the neck, and a field that
 * takes the name of a chord or scale, which is then drawn on it.
 */
export function Fretboard({ track, cursor }: FretboardProps) {
  const field = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  const [typed, setTyped] = useState('');
  /** The name whose shape is asked for, or nothing. */
  const [asked, setAsked] = useState('');

  const { strings, capo } = track;
  const tuning = useMemo(() => tuningOf(track), [track]);
  const shape = useMemo(() => (asked ? namedShape(tuning, asked) : null), [tuning, asked]);
  const drawn = shape?.ok ? shape : null;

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
    <FretboardNeck track={track} cursor={cursor} drawing={drawn}>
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
    </FretboardNeck>
  );
}
