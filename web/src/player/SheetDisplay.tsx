import { useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { createSheet } from './engine.ts';
import type { Sheet, SheetLook } from './engine.ts';
import type { Score } from './notes.ts';

const STRING_COLOURS = 8;

// The sheet is drawn by alphaTab, which takes colours and sizes as values, so
// they are read from the look's tokens where the sheet sits.
function readLook(element: HTMLElement): SheetLook {
  const style = getComputedStyle(element);
  const token = (name: string) => style.getPropertyValue(name).trim();
  const pixels = (name: string, otherwise: number) => Number.parseFloat(token(name)) || otherwise;
  return {
    font: token('--font-legend').split(',')[0].replaceAll(/['"]/g, '').trim() || 'sans-serif',
    textSize: pixels('--type-sheet', 14),
    fretSize: pixels('--type-sheet-fret', 15),
    notation: token('--lamp'),
    quiet: token('--glass-legend'),
    staff: token('--staff'),
    strings: Array.from({ length: STRING_COLOURS }, (_, i) => token(`--string-${i + 1}`)).filter(Boolean),
  };
}

function prefersReducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

type SheetDisplayProps = {
  score: Score;
  trackIndex: number;
  /** The chosen bar, counted from 0. It is marked, and brought into view when it changes. */
  bar: number;
  onPickBar: (bar: number) => void;
  /** Kept drawn but out of sight, so switching it back on is instant. */
  hidden: boolean;
};

/** The sheet display: alphaTab's own notation and tab for the track, with the chosen bar marked. */
export function SheetDisplay({ score, trackIndex, bar, onPickBar, hidden }: SheetDisplayProps) {
  const scroller = useRef<HTMLElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const shownTrack = useRef(trackIndex);
  // Replaced each time a drawing finishes or fails, so the mark is placed again.
  const [drawing, setDrawing] = useState<{ sheet: Sheet } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = host.current!;
    const made: { sheet?: Sheet } = {};
    made.sheet = createSheet(
      element,
      score,
      shownTrack.current,
      readLook(element),
      () => {
        if (made.sheet) {
          setDrawing({ sheet: made.sheet });
          setFailed(false);
        }
      },
      () => {
        if (made.sheet) {
          setDrawing({ sheet: made.sheet });
        }
        setFailed(true);
      },
    );
    return () => {
      made.sheet?.destroy();
      made.sheet = undefined;
    };
  }, [score]);

  // Waits for the first drawing to finish or fail: alphaTab is not ready to be given another track before it.
  useEffect(() => {
    if (drawing && shownTrack.current !== trackIndex) {
      shownTrack.current = trackIndex;
      drawing.sheet.showTrack(trackIndex);
    }
  }, [drawing, trackIndex]);

  const mark = drawing?.sheet.barRect(bar) ?? null;
  const markTop = mark?.y;
  const markHeight = mark?.height;

  useEffect(() => {
    const view = scroller.current;
    if (!view || markTop === undefined || markHeight === undefined || hidden) {
      return;
    }
    const top = host.current!.offsetTop + markTop;
    if (top < view.scrollTop || top + markHeight > view.scrollTop + view.clientHeight) {
      const room = Math.max(0, (view.clientHeight - markHeight) / 4);
      view.scrollTo({ top: Math.max(0, top - room), behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }
  }, [bar, markTop, markHeight, hidden]);

  function pick(event: MouseEvent) {
    const box = host.current!.getBoundingClientRect();
    const picked = drawing?.sheet.barAt(event.clientX - box.left, event.clientY - box.top);
    if (picked !== null && picked !== undefined) {
      onPickBar(picked);
    }
  }

  return (
    // Focusable so the keyboard can scroll it. The bars themselves are chosen with the bar keys.
    <section className="sheet" aria-label="Sheet" hidden={hidden} tabIndex={0} ref={scroller}>
      {failed && <p role="alert">The sheet could not be drawn.</p>}
      {!failed && !drawing && <p className="quiet">Drawing the sheet.</p>}
      <div className="sheet-page" onClick={pick}>
        {/* Drawn behind the sheet, so it never covers what alphaTab draws. */}
        {mark && (
          <span
            className="sheet-mark"
            data-bar={bar + 1}
            style={{ left: mark.x, top: mark.y, width: mark.width, height: mark.height }}
          />
        )}
        <div className="sheet-surface" ref={host} />
      </div>
    </section>
  );
}
