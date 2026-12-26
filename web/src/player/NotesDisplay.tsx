import { Fragment, useEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import { momentInWords } from './notes.ts';
import type { Moment, TrackInfo } from './notes.ts';

/** How many string colours the look has. A string past the last one starts again at the first. */
const STRING_COLOURS = 8;

function stringColour(number: number) {
  return { '--string': `var(--string-${((number - 1) % STRING_COLOURS) + 1})` } as CSSProperties;
}

/**
 * The notes display: one bar of one track as strings and frets. Each string
 * is a row, highest at the top as in tab, and time runs from left to right.
 * A moment takes room by how long it lasts, but never less than its fret
 * numbers need, so numbers do not run together; a crowded bar scrolls sideways.
 * `now` is the place in `moments` of the one the player is at: a line marks
 * it, and it is kept in view.
 */
export function NotesDisplay({ track, moments, now }: { track: TrackInfo; moments: Moment[]; now: number }) {
  const grid = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLSpanElement>(null);

  // In a crowded bar the moment being played can be off to the side.
  useEffect(() => {
    const view = grid.current;
    const mark = line.current;
    if (!view || !mark) {
      return;
    }
    const names = view.querySelector<HTMLElement>('.notes-string')?.offsetWidth ?? 0;
    const left = mark.offsetLeft - names;
    if (left < view.scrollLeft || mark.offsetLeft > view.scrollLeft + view.clientWidth - names) {
      view.scrollLeft = Math.max(0, left);
    }
  }, [now]);

  if (track.strings.length === 0) {
    return (
      <section className="notes" aria-label="Notes">
        <p className="notes-words quiet">This track has no tab, so there are no frets to show.</p>
      </section>
    );
  }

  const played = moments.filter((moment) => moment.notes.length > 0);
  const columns = moments.map((moment) => `minmax(max-content, ${moment.length}fr)`).join(' ') || '1fr';

  return (
    <section className="notes" aria-label="Notes" style={{ '--strings': track.strings.length } as CSSProperties}>
      {/* The drawing is for the eye. A screen reader gets the same notes as the list below. */}
      <div
        className="notes-grid"
        aria-hidden="true"
        ref={grid}
        style={{ gridTemplateColumns: `max-content ${columns}` }}
      >
        {track.strings.map((string) => (
          <Fragment key={string.number}>
            <span className="notes-string" style={{ gridRow: string.number, ...stringColour(string.number) }}>
              {string.number} <span className="as-typed">{string.note}</span>
            </span>
            <span className="notes-line" style={{ gridRow: string.number, ...stringColour(string.number) }} />
          </Fragment>
        ))}
        {now >= 0 && now < moments.length && (
          <span className="notes-now" ref={line} style={{ gridRow: `1 / span ${track.strings.length}`, gridColumn: now + 2 }} />
        )}
        {moments.flatMap((moment, column) =>
          moment.notes.map((note, i) => (
            <span
              key={`${column}-${i}`}
              className={`notes-fret${note.dead ? ' dead' : ''}${note.tied ? ' tied' : ''}`}
              style={{ gridRow: note.string, gridColumn: column + 2, ...stringColour(note.string) }}
            >
              {note.dead ? 'X' : note.fret}
            </span>
          )),
        )}
      </div>
      {played.length === 0 ? (
        <p className="notes-words quiet">No notes in this bar.</p>
      ) : (
        <ol className="unseen">
          {played.map((moment, i) => (
            <li key={i}>{momentInWords(moment)}</li>
          ))}
        </ol>
      )}
    </section>
  );
}
