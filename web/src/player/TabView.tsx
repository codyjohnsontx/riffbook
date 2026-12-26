// The playing screen for one tab file. This module and everything it imports
// (alphaTab among it) is loaded when a tab opens, not with the app.
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { TabFile } from '../app/api.ts';
import { GlassDisplay } from '../look/GlassDisplay.tsx';
import { LitButton } from '../look/LitButton.tsx';
import { PlayKey } from '../look/PlayKey.tsx';
import { Selector } from '../look/Selector.tsx';
import { SoftKey } from '../look/SoftKey.tsx';
import { readScore } from './engine.ts';
import type { Sound } from './engine.ts';
import { barMoments, momentAt, trackInfos } from './notes.ts';
import type { PlayedTimes, Score } from './notes.ts';
import { NotesDisplay } from './NotesDisplay.tsx';
import { SheetDisplay } from './SheetDisplay.tsx';
import type { Transport } from './SheetDisplay.tsx';
import './player.css';

type TabViewProps = {
  title: string;
  artist?: string | null;
  /** The library's short summaries, such as "Guitar, Bass" and "Dropped D, Standard". */
  instruments?: string | null;
  tunings?: string | null;
  file: TabFile;
  /** Runs once, the first time the tab is heard after it was opened. */
  onPlayed?: () => void;
  /** Keys for the open tab, such as Share link, shown beside its name. */
  actions?: ReactNode;
};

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

function Player({
  score,
  tags,
  head,
  actions,
  onPlayed,
}: {
  score: Score;
  tags: string;
  head: ReactNode;
  actions?: ReactNode;
  onPlayed?: () => void;
}) {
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
  /** How many times a bar was chosen by hand. */
  const [choices, setChoices] = useState(0);
  const transport = useRef<Transport>(null);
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

  function goToBar(to: number) {
    const next = Math.min(barCount - 1, Math.max(0, to));
    showChosen(next);
    transport.current?.seekBar(next);
  }

  function restart() {
    showChosen(0);
    transport.current?.restart();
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

  // Each key switches its own display. The last one lit stays lit.
  function toggle(display: 'notes' | 'sheet') {
    const next = { ...shown, [display]: !shown[display] };
    if (next.notes || next.sheet) {
      setShown(next);
    }
  }

  return (
    <>
      <div className="tab-top">
        {head}
        {actions}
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
            {/* Read out when a bar is chosen by hand. While playing it would be read out every bar. */}
            <span className="bar-count" aria-live={playing ? 'off' : 'polite'}>
              Bar {bar + 1} of {barCount}
            </span>
          </>
        }
      >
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
          onPickBar={goToBar}
          events={{
            onSound: setSound,
            onPlaying(now) {
              playingNow.current = now;
              setPlaying(now);
            },
            onPosition: follow,
            onTimes: setTimes,
            onHeld: () => setHeld(true),
          }}
          hidden={!shown.sheet}
        />
      </GlassDisplay>
      <div className="player-keys">
        <div className="key-group" role="group" aria-label="Transport">
          <PlayKey playing={playing} disabled={!ready} onClick={playOrPause} />
          <LitButton onClick={restart}>Restart</LitButton>
          <LitButton disabled={bar === 0} onClick={() => goToBar(bar - 1)}>
            Prev bar
          </LitButton>
          <LitButton disabled={bar >= barCount - 1} onClick={() => goToBar(bar + 1)}>
            Next bar
          </LitButton>
        </div>
        <LitButton pressed={autoScroll} onClick={() => setAutoScroll(!autoScroll)}>
          Auto-scroll
        </LitButton>
        <div className="key-group" role="group" aria-label="Displays">
          <LitButton pressed={shown.notes} onClick={() => toggle('notes')}>
            Notes
          </LitButton>
          <LitButton pressed={shown.sheet} onClick={() => toggle('sheet')}>
            Sheet
          </LitButton>
        </div>
      </div>
    </>
  );
}

/** The open tab: its name, the notes and sheet displays and the keys that play it, or a message when the file cannot be read. */
export function TabView({ title, artist, instruments, tunings, file, onPlayed, actions }: TabViewProps) {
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
  return <Player score={score} tags={tags} head={head} actions={actions} onPlayed={onPlayed} />;
}
