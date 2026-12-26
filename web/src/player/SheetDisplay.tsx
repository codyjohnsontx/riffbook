import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent, Ref } from 'react';
import { createSheet, prefersReducedMotion } from './engine.ts';
import type { Rect, Sheet, SheetEvents, SheetLook } from './engine.ts';
import type { Score } from './notes.ts';
import type { Loop, Practice } from './practice.ts';
import { STRING_COLOURS } from './strings.ts';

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
export type Transport = Pick<Sheet, 'play' | 'pause' | 'seekBar' | 'restart' | 'loadSound' | 'playBars' | 'stopBars'>;

/** What the player reports while the sheet is on the screen. */
export type PlayerEvents = Pick<
  SheetEvents,
  'onSound' | 'onPlaying' | 'onPosition' | 'onTimes' | 'onHeld' | 'onTempo' | 'onCountIn' | 'onCursor'
>;

/** Where the bars of a loop were drawn: one place for each line of the sheet the loop is on. */
function loopMarks(sheet: Sheet, loop: Loop) {
  const lines: Rect[] = [];
  for (let bar = loop.from; bar <= loop.to; bar += 1) {
    const rect = sheet.barRect(bar);
    const line = lines.at(-1);
    if (!rect) {
      continue;
    }
    if (line && line.y === rect.y) {
      const right = Math.max(line.x + line.width, rect.x + rect.width);
      line.x = Math.min(line.x, rect.x);
      line.width = right - line.x;
      line.height = Math.max(line.height, rect.height);
    } else {
      lines.push({ ...rect });
    }
  }
  return lines;
}

type SheetDisplayProps = {
  score: Score;
  trackIndex: number;
  /** The chosen bar, counted from 0. It is marked. */
  bar: number;
  /** On, the marked bar is kept in view. Off, the sheet moves only for a bar chosen by hand. */
  autoScroll: boolean;
  /** How many times a bar was chosen by hand. Each time, the marked bar is brought into view. */
  choices: number;
  /** A bar was clicked. `extend` is true for a click with Shift held, which asks for a loop up to that bar. */
  onPickBar: (bar: number, extend: boolean) => void;
  /** How the player plays the tab: speed, loop, clicks, mutes and solos. */
  practice: Practice;
  /** The bars to draw as a loop. While a loop is being chosen this is its first end. */
  loop: Loop | null;
  /** Ranges of bars a lesson points at. Each is drawn with a line round it. */
  pointed?: Loop[];
  events: PlayerEvents;
  /** Gives the keys of the screen the player. Before the sheet is made, and after it is gone, they do nothing. */
  ref?: Ref<Transport>;
  /** Kept drawn but out of sight, so switching it back on is instant. */
  hidden: boolean;
};

/** The sheet display: alphaTab's own notation and tab for the track, with the chosen bar marked. */
export function SheetDisplay({
  score,
  trackIndex,
  bar,
  autoScroll,
  choices,
  onPickBar,
  practice,
  loop,
  pointed,
  events,
  hidden,
  ref,
}: SheetDisplayProps) {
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
      // Without a sheet there is nothing to play, and the one who asked is told so.
      playBars: (range, ended) => (player.current ? player.current.playBars(range, ended) : ended(false)),
      stopBars: () => player.current?.stopBars(),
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
      onTempo: (bpm) => made.sheet && latest.current.onTempo(bpm),
      onCountIn: (beat) => made.sheet && latest.current.onCountIn(beat),
      onCursor: (notes) => made.sheet && latest.current.onCursor(notes),
    });
    player.current = made.sheet;
    return () => {
      player.current = null;
      made.sheet?.destroy();
      made.sheet = undefined;
    };
  }, [score]);

  // The player is told how to play each time a setting changes, and again when a sheet is made.
  useEffect(() => {
    player.current?.setPractice(practice);
  }, [score, practice]);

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
  const loopFrom = loop?.from;
  const loopTo = loop?.to;
  const looped = useMemo(
    () => (drawing && loopFrom !== undefined && loopTo !== undefined ? loopMarks(drawing.sheet, { from: loopFrom, to: loopTo }) : []),
    [drawing, loopFrom, loopTo],
  );
  // The ranges as words, so that the marks are placed again only when the ranges themselves change.
  const pointedKey = (pointed ?? []).map((range) => `${range.from}-${range.to}`).join(' ');
  const pointedMarks = useMemo(
    () =>
      drawing && pointedKey
        ? pointedKey.split(' ').flatMap((range) => {
            const [from, to] = range.split('-').map(Number);
            return loopMarks(drawing.sheet, { from, to });
          })
        : [],
    [drawing, pointedKey],
  );

  // How high the sheet is. Another display switched on beside it takes some of its height, and the
  // marked bar is then looked for again.
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const view = scroller.current;
    if (!view || typeof ResizeObserver !== 'function') {
      return;
    }
    const watching = new ResizeObserver(() => setHeight(view.clientHeight));
    watching.observe(view);
    return () => watching.disconnect();
  }, []);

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
      const room = (view.clientHeight - markHeight) / 4;
      // A bar taller than the sheet is shown from its foot up, which is where its tab is.
      const to = room >= 0 ? top - room : top + markHeight - view.clientHeight;
      view.scrollTo({ top: Math.max(0, to), behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }
  }, [bar, markTop, markHeight, hidden, autoScroll, choices, height]);

  function pick(event: MouseEvent) {
    const box = host.current!.getBoundingClientRect();
    const picked = drawing?.sheet.barAt(event.clientX - box.left, event.clientY - box.top);
    if (picked !== null && picked !== undefined) {
      onPickBar(picked, event.shiftKey);
    }
  }

  return (
    // Focusable so the keyboard can scroll it. The bars themselves are chosen with the bar keys.
    <section className="sheet" aria-label="Sheet" hidden={hidden} tabIndex={0} ref={scroller}>
      {failed && <p role="alert">The sheet could not be drawn.</p>}
      {!failed && !drawing && <p className="quiet">Drawing the sheet.</p>}
      {/* A click with Shift held would otherwise select the words of the page from wherever the last click was. */}
      <div className="sheet-page" onClick={pick} onMouseDown={(event) => event.shiftKey && event.preventDefault()}>
        {/* Drawn behind the sheet, so it never covers what alphaTab draws. */}
        {looped.map((line, i) => (
          <span
            key={i}
            className={`sheet-loop${i === 0 ? ' starts' : ''}${i === looped.length - 1 ? ' ends' : ''}`}
            style={{ left: line.x, top: line.y, width: line.width, height: line.height }}
          />
        ))}
        {pointedMarks.map((line, i) => (
          <span
            key={`pointed${i}`}
            className="sheet-pointed"
            style={{ left: line.x, top: line.y, width: line.width, height: line.height }}
          />
        ))}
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
