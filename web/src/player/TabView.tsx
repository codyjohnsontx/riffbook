// The playing screen for one tab file. This module and everything it imports
// (alphaTab among it) is loaded when a tab opens, not with the app.
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { TabFile } from '../app/api.ts';
import { GlassDisplay } from '../look/GlassDisplay.tsx';
import { LitButton } from '../look/LitButton.tsx';
import { PlayKey } from '../look/PlayKey.tsx';
import { Selector } from '../look/Selector.tsx';
import { SoftKey } from '../look/SoftKey.tsx';
import { createCursorNotes } from './cursorNotes.ts';
import { readScore } from './engine.ts';
import type { Sound } from './engine.ts';
import { Fretboard } from './Fretboard.tsx';
import { barMoments, momentAt, trackInfos } from './notes.ts';
import type { PlayedTimes, Score } from './notes.ts';
import { NotesDisplay } from './NotesDisplay.tsx';
import { keepInLoop, loopBetween } from './practice.ts';
import type { Loop } from './practice.ts';
import { CountIn, PracticeTools } from './PracticeTools.tsx';
import { SheetDisplay } from './SheetDisplay.tsx';
import type { Transport } from './SheetDisplay.tsx';
import { usePractice } from './usePractice.ts';
import './player.css';

type TabViewProps = {
  title: string;
  artist?: string | null;
  /** The library's short summaries, such as "Guitar, Bass" and "Dropped D, Standard". */
  instruments?: string | null;
  tunings?: string | null;
  file: TabFile;
  /** The name the device keeps this tab's practice settings under. Without it they last until the tab is closed. */
  tabId?: string;
  /** Runs once, the first time the tab is heard after it was opened. */
  onPlayed?: () => void;
};

/** The phone layout of the styles: phone width, or a phone held sideways. Only there are the practice tools a drawer, opened with the Practice key. */
const PHONE_WIDTH = '(max-width: 640px), (max-height: 499px)';

function isPhoneWidth() {
  return typeof matchMedia === 'function' && matchMedia(PHONE_WIDTH).matches;
}

function onWidthChange(changed: () => void) {
  if (typeof matchMedia !== 'function') {
    return () => {};
  }
  const query = matchMedia(PHONE_WIDTH);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
}

/** Space is left alone where it already does something: it types in a field and presses a key that has the focus. */
function usesSpace(target: EventTarget | null) {
  return (
    target instanceof Element &&
    target.closest(
      'input, textarea, select, button, summary, [contenteditable=""], [contenteditable="true"], [role="button"], [role="textbox"]',
    ) !== null
  );
}

/** What the window says about the sounds, when there is something to say. */
function SoundNotice({ sound, held, onLoadAgain }: { sound: Sound; held: boolean; onLoadAgain: () => void }) {
  if (sound.status === 'loading') {
    return (
      <span className="sound-notice" role="status">
        Loading sounds{sound.percent === null ? '' : ` ${sound.percent}%`}
      </span>
    );
  }
  if (sound.status === 'failed') {
    return (
      <span className="sound-notice">
        <span role="alert">The sounds did not load.</span>
        <SoftKey label="Load the sounds again" onClick={onLoadAgain}>
          Try again
        </SoftKey>
      </span>
    );
  }
  if (held) {
    return (
      <span className="sound-notice" role="alert">
        The browser is holding the sound back. Press Play again.
      </span>
    );
  }
  return null;
}

type PlayerProps = { score: Score; tags: string; head: ReactNode; tabId?: string; onPlayed?: () => void };

function Player({ score, tags, head, tabId, onPlayed }: PlayerProps) {
  const tracks = useMemo(() => trackInfos(score), [score]);
  const barCount = score.masterBars.length;
  const [trackIndex, setTrackIndex] = useState(0);
  /** The chosen bar, counted from 0, and how many ticks into it the player is. */
  const [place, setPlace] = useState({ bar: 0, tick: 0 });
  const [shown, setShown] = useState({ notes: true, sheet: true });
  const [sound, setSound] = useState<Sound>({ status: 'loading', percent: null });
  const [playing, setPlaying] = useState(false);
  const [held, setHeld] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const phone = useSyncExternalStore(onWidthChange, isPhoneWidth);
  const [drawerOpen, setDrawerOpen] = useState(false);
  /** The tab's own tempo where the player is. */
  const [tempo, setTempo] = useState(score.tempo);
  /** The beat of the count-in being heard, if any. */
  const [countIn, setCountIn] = useState<number | null>(null);
  /** Set while the two ends of a loop are being chosen: the first end, once it has been. */
  const [choosing, setChoosing] = useState<{ first: number | null } | null>(null);
  /** How many times a bar was chosen by hand. */
  const [choices, setChoices] = useState(0);
  const transport = useRef<Transport>(null);
  /** The notes under the player's cursor. The fretboard display lights them without this screen being drawn again. */
  const [cursor] = useState(createCursorNotes);
  /** Whether the player last said it was playing. Its reports can arrive faster than the screen is drawn. */
  const playingNow = useRef(false);
  const heard = useRef(false);
  /** How far into the chosen bar the player last said it was. On a track with no tab, `place` does not keep up with it. */
  const reached = useRef(0);
  const [times, setTimes] = useState<PlayedTimes | null>(null);
  const bar = place.bar;
  const moments = useMemo(() => barMoments(score, trackIndex, bar, times), [score, trackIndex, bar, times]);
  const ready = sound.status === 'ready';

  /** What is on the screen now, for the reports of the player, which arrive between renders. */
  const latest = useRef({ bar, moments });
  useLayoutEffect(() => {
    latest.current = { bar, moments };
  });

  // The player reports its place many times a second. The screen changes only
  // on another bar, or on another moment of the bar it shows.
  function follow(toBar: number, tick: number, jumped: boolean) {
    const now = latest.current;
    reached.current = tick;
    if (playingNow.current && !jumped && !heard.current) {
      // Unless it is sent somewhere, the place moves only while sound comes out, so this is the first of it since the tab was opened.
      heard.current = true;
      onPlayed?.();
    }
    setPlace((was) =>
      was.bar === toBar && (now.bar !== toBar || momentAt(now.moments, was.tick) === momentAt(now.moments, tick))
        ? was
        : { bar: toBar, tick },
    );
  }

  function showChosen(chosen: number) {
    reached.current = 0;
    setPlace({ bar: chosen, tick: 0 });
    setChoices((was) => was + 1);
  }

  // What the device kept for this tab arrives a moment after it opens. A loop starts at its first bar.
  const [practice, changePractice] = usePractice(tabId, tracks.length, barCount, (kept) => {
    if (kept.loop) {
      showChosen(kept.loop.from);
    }
  });
  const loop = practice.loop;
  // While the ends of a new loop are chosen the old one holds nothing, so every bar can be reached.
  const played = useMemo(() => (choosing ? { ...practice, loop: null } : practice), [choosing, practice]);
  const firstBar = played.loop?.from ?? 0;
  const lastBar = played.loop?.to ?? barCount - 1;

  // With a loop, the bars outside it are not gone to: the nearest end of the loop is.
  function goToBar(to: number) {
    const next = keepInLoop(Math.min(barCount - 1, Math.max(0, to)), played.loop);
    showChosen(next);
    transport.current?.seekBar(next);
  }

  function restart() {
    showChosen(firstBar);
    transport.current?.restart();
  }

  // The player goes to the first bar of a new loop by itself, but not when it is given the loop it has.
  function setLoop(next: Loop) {
    if (played.loop?.from === next.from && played.loop.to === next.to) {
      transport.current?.restart();
    }
    setChoosing(null);
    changePractice((was) => ({ ...was, loop: next }));
    showChosen(next.from);
  }

  // Giving up brings back the loop there was, and the player goes to its first bar.
  function chooseLoop() {
    if (!choosing) {
      setChoosing({ first: null });
      return;
    }
    setChoosing(null);
    if (loop) {
      showChosen(loop.from);
    }
  }

  function clearLoop() {
    setChoosing(null);
    if (loop) {
      changePractice((was) => ({ ...was, loop: null }));
    }
  }

  // A click on a bar goes to it. With Shift held it loops from the chosen bar to the clicked one, and
  // after Set loop the next two bars are the ends of the loop, in either order.
  function pickBar(picked: number, extend: boolean) {
    if (choosing) {
      if (choosing.first === null) {
        setChoosing({ first: picked });
      } else {
        setLoop(loopBetween(choosing.first, picked));
      }
    } else if (extend) {
      setLoop(loopBetween(bar, picked));
    } else {
      goToBar(picked);
    }
  }

  function playOrPause() {
    setHeld(false);
    if (playing) {
      transport.current?.pause();
    } else {
      transport.current?.play();
    }
  }

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const modified = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
    if (event.key !== ' ' || modified || event.defaultPrevented || !ready || usesSpace(event.target)) {
      return;
    }
    // Otherwise Space also scrolls the page.
    event.preventDefault();
    if (!event.repeat) {
      playOrPause();
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  // Each key switches its own display. The last one lit stays lit. Whether the fretboard is shown is
  // a practice setting, kept for the tab; the other two start lit each time a tab is opened.
  const fretboardShown = practice.fretboard;
  function toggle(display: 'notes' | 'sheet' | 'fretboard') {
    const next = { ...shown, fretboard: fretboardShown };
    next[display] = !next[display];
    if (!next.notes && !next.sheet && !next.fretboard) {
      return;
    }
    if (display === 'fretboard') {
      changePractice((was) => ({ ...was, fretboard: next.fretboard }));
    } else {
      setShown({ notes: next.notes, sheet: next.sheet });
    }
  }

  // In a window too low for every display that is shown, the displays scroll. The fretboard is the
  // last of them, so the window is scrolled down to it when it is shown. Left where they were, the
  // displays would look as before and the Fretboard key would seem to do nothing.
  const displays = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (fretboardShown && displays.current) {
      displays.current.scrollTop = displays.current.scrollHeight;
    }
  }, [fretboardShown]);

  return (
    <>
      <div className="tab-top">
        {head}
        {tracks.length > 1 && (
          <Selector
            name="Track"
            value={String(trackIndex)}
            options={tracks.map((track) => ({ value: String(track.index), label: track.name }))}
            onChange={(value) => {
              const tick = reached.current;
              setTrackIndex(Number(value));
              setPlace((was) => ({ bar: was.bar, tick }));
            }}
          />
        )}
      </div>
      <GlassDisplay
        className="player-window"
        status={
          <>
            <span className="quiet">{tags}</span>
            <SoundNotice sound={sound} held={held} onLoadAgain={() => transport.current?.loadSound()} />
            {choosing && (
              <span className="loop-prompt">
                <span role="status">
                  {choosing.first === null
                    ? 'Loop: choose the first bar'
                    : `Loop from bar ${choosing.first + 1}: choose the last bar`}
                </span>
                {/* The bar keys choose a bar without a click on the sheet. This key takes that bar. */}
                <SoftKey onClick={() => pickBar(bar, false)}>Use bar {bar + 1}</SoftKey>
              </span>
            )}
            {/* Read out when a bar is chosen by hand. While playing it would be read out every bar. */}
            <span className="bar-count" aria-live={playing ? 'off' : 'polite'}>
              Bar {bar + 1} of {barCount}
            </span>
          </>
        }
      >
        <div className="player-displays" ref={displays}>
          {shown.notes && (
            <NotesDisplay
              key={`${trackIndex}-${bar}`}
              track={tracks[trackIndex]}
              moments={moments}
              now={momentAt(moments, place.tick)}
            />
          )}
          <SheetDisplay
            ref={transport}
            score={score}
            trackIndex={trackIndex}
            bar={bar}
            autoScroll={autoScroll}
            choices={choices}
            onPickBar={pickBar}
            practice={played}
            loop={choosing && choosing.first !== null ? { from: choosing.first, to: choosing.first } : loop}
            events={{
              onSound: setSound,
              onPlaying(now) {
                playingNow.current = now;
                setPlaying(now);
              },
              onPosition: follow,
              onTimes: setTimes,
              onHeld: () => setHeld(true),
              onTempo: setTempo,
              onCountIn: setCountIn,
              onCursor: cursor.report,
            }}
            hidden={!shown.sheet}
          />
          {fretboardShown && <Fretboard track={tracks[trackIndex]} cursor={cursor} />}
        </div>
        {countIn !== null && <CountIn beat={countIn} />}
      </GlassDisplay>
      <div className="player-keys">
        <div className="key-group" role="group" aria-label="Transport">
          <PlayKey playing={playing} disabled={!ready} onClick={playOrPause} />
          <LitButton onClick={restart}>Restart</LitButton>
          <LitButton disabled={bar <= firstBar} onClick={() => goToBar(bar - 1)}>
            Prev bar
          </LitButton>
          <LitButton disabled={bar >= lastBar} onClick={() => goToBar(bar + 1)}>
            Next bar
          </LitButton>
        </div>
        {phone && (
          <LitButton pressed={drawerOpen} onClick={() => setDrawerOpen(!drawerOpen)}>
            Practice
          </LitButton>
        )}
        <div className="key-group" role="group" aria-label="Displays">
          <LitButton pressed={shown.notes} onClick={() => toggle('notes')}>
            Notes
          </LitButton>
          <LitButton pressed={shown.sheet} onClick={() => toggle('sheet')}>
            Sheet
          </LitButton>
          <LitButton pressed={fretboardShown} onClick={() => toggle('fretboard')}>
            Fretboard
          </LitButton>
        </div>
        {(!phone || drawerOpen) && (
          <PracticeTools
            practice={practice}
            onChange={changePractice}
            tracks={tracks}
            tempo={tempo}
            choosingLoop={choosing !== null}
            onSetLoop={chooseLoop}
            onClearLoop={clearLoop}
            autoScroll={autoScroll}
            onAutoScroll={setAutoScroll}
          />
        )}
      </div>
    </>
  );
}

/** The open tab: its name, the notes, sheet and fretboard displays and the keys that play it, or a message when the file cannot be read. */
export function TabView({ title, artist, instruments, tunings, file, tabId, onPlayed }: TabViewProps) {
  const score = useMemo(() => {
    try {
      return readScore(file.bytes, file.format);
    } catch {
      return null;
    }
  }, [file]);
  const tags = [instruments, tunings].filter(Boolean).join(' / ');

  const head = (
    <header className="tab-head">
      <h2 className="tab-title">{title}</h2>
      {artist && <p>{artist}</p>}
    </header>
  );

  if (!score) {
    return (
      <>
        <div className="tab-top">{head}</div>
        <GlassDisplay>
          <p role="alert">This file could not be read. It may be damaged, or not a tab file.</p>
        </GlassDisplay>
      </>
    );
  }
  return <Player score={score} tags={tags} head={head} tabId={tabId} onPlayed={onPlayed} />;
}
