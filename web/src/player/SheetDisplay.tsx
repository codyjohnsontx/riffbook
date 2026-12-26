import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type { MouseEvent, Ref } from 'react';
import { createSheet, prefersReducedMotion } from './engine.ts';
import type { Sheet, SheetEvents, SheetLook } from './engine.ts';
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

/** The player that comes with the sheet, as the screen's keys use it. */
export type Transport = Pick<Sheet, 'play' | 'pause' | 'seekBar' | 'restart' | 'loadSound'>;

/** What the player reports while the sheet is on the screen. */
export type PlayerEvents = Pick<SheetEvents, 'onSound' | 'onPlaying' | 'onPosition' | 'onTimes' | 'onHeld'>;

type SheetDisplayProps = {
  score: Score;
  trackIndex: number;
  /** The chosen bar, counted from 0. It is marked. */
  bar: number;
  /** On, the marked bar is kept in view. Off, the sheet moves only for a bar chosen by hand. */
  autoScroll: boolean;
  /** How many times a bar was chosen by hand. Each time, the marked bar is brought into view. */
  choices: number;
  onPickBar: (bar: number) => void;
  events: PlayerEvents;
  /** Gives the keys of the screen the player. Before the sheet is made, and after it is gone, they do nothing. */
  ref?: Ref<Transport>;
  /** Kept drawn but out of sight, so switching it back on is instant. */
  hidden: boolean;
};

/** The sheet display: alphaTab's own notation and tab for the track, with the chosen bar marked. */
export function SheetDisplay({ score, trackIndex, bar, autoScroll, choices, onPickBar, events, hidden, ref }: SheetDisplayProps) {
  const scroller = useRef<HTMLElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const shownTrack = useRef(trackIndex);
  const shownChoice = useRef(choices);
  const player = useRef<Sheet | null>(null);
  // The sheet outlives many renders, so it reports to whatever the screen passed last.
  const latest = useRef(events);
  useLayoutEffect(() => {
    latest.current = events;
  });

  useImperativeHandle(
    ref,
    () => ({
      play: () => player.current?.play(),
      pause: () => player.current?.pause(),
      seekBar: (barIndex) => player.current?.seekBar(barIndex),
      restart: () => player.current?.restart(),
      loadSound: () => player.current?.loadSound(),
    }),
    [],
  );
  // Replaced each time a drawing finishes or fails, so the mark is placed again.
  const [drawing, setDrawing] = useState<{ sheet: Sheet } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = host.current!;
    const made: { sheet?: Sheet } = {};
    // A sheet that has been put away may still have reports on their way; they are dropped.
    made.sheet = createSheet(element, score, shownTrack.current, readLook(element), {
      onDrawn() {
        if (made.sheet) {
          setDrawing({ sheet: made.sheet });
          setFailed(false);
        }
      },
      onError() {
        if (made.sheet) {
          setDrawing({ sheet: made.sheet });
        }
        setFailed(true);
      },
      onSound: (sound) => made.sheet && latest.current.onSound(sound),
      onPlaying: (playing) => made.sheet && latest.current.onPlaying(playing),
      onPosition: (at, tick, jumped) => made.sheet && latest.current.onPosition(at, tick, jumped),
      onTimes: (times) => made.sheet && latest.current.onTimes(times),
      onHeld: () => made.sheet && latest.current.onHeld(),
    });
    player.current = made.sheet;
    return () => {
      player.current = null;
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
    if (!autoScroll && shownChoice.current === choices) {
      return;
    }
    shownChoice.current = choices;
    const top = host.current!.offsetTop + markTop;
    if (top < view.scrollTop || top + markHeight > view.scrollTop + view.clientHeight) {
      const room = Math.max(0, (view.clientHeight - markHeight) / 4);
      view.scrollTo({ top: Math.max(0, top - room), behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }
  }, [bar, markTop, markHeight, hidden, autoScroll, choices]);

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
