// The playing screen for one tab file. This module and everything it imports
// (alphaTab among it) is loaded when a tab opens, not with the app.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { TabFile } from '../app/api.ts';
import { GlassDisplay } from '../look/GlassDisplay.tsx';
import { LitButton } from '../look/LitButton.tsx';
import { Selector } from '../look/Selector.tsx';
import { readScore } from './engine.ts';
import { barMoments, trackInfos } from './notes.ts';
import type { Score } from './notes.ts';
import { NotesDisplay } from './NotesDisplay.tsx';
import { SheetDisplay } from './SheetDisplay.tsx';
import './player.css';

type TabViewProps = {
  title: string;
  artist?: string | null;
  /** The library's short summaries, such as "Guitar, Bass" and "Dropped D, Standard". */
  instruments?: string | null;
  tunings?: string | null;
  file: TabFile;
};

function isTyping(target: EventTarget | null) {
  return target instanceof Element && target.closest('input, select, textarea, [contenteditable]') !== null;
}

function Player({ score, tags, head }: { score: Score; tags: string; head: ReactNode }) {
  const tracks = useMemo(() => trackInfos(score), [score]);
  const barCount = score.masterBars.length;
  const [trackIndex, setTrackIndex] = useState(0);
  const [bar, setBar] = useState(0);
  const [shown, setShown] = useState({ notes: true, sheet: true });
  const moments = useMemo(() => barMoments(score, trackIndex, bar), [score, trackIndex, bar]);

  const step = useCallback(
    (by: number) => setBar((now) => Math.min(barCount - 1, Math.max(0, now + by))),
    [barCount],
  );

  // Left and right arrows step the bar from anywhere on the screen, so a
  // player can keep their hands off the mouse.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      if (isTyping(event.target) || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) {
        return;
      }
      event.preventDefault();
      step(event.key === 'ArrowLeft' ? -1 : 1);
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [step]);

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
        {tracks.length > 1 && (
          <Selector
            name="Track"
            value={String(trackIndex)}
            options={tracks.map((track) => ({ value: String(track.index), label: track.name }))}
            onChange={(value) => setTrackIndex(Number(value))}
          />
        )}
      </div>
      <GlassDisplay
        className="player-window"
        status={
          <>
            <span className="quiet">{tags}</span>
            <span className="bar-count" aria-live="polite">
              Bar {bar + 1} of {barCount}
            </span>
          </>
        }
      >
        {shown.notes && <NotesDisplay track={tracks[trackIndex]} moments={moments} />}
        <SheetDisplay score={score} trackIndex={trackIndex} bar={bar} onPickBar={setBar} hidden={!shown.sheet} />
      </GlassDisplay>
      <div className="tab-keys">
        <div className="key-group">
          <LitButton disabled={bar === 0} onClick={() => step(-1)}>
            Prev bar
          </LitButton>
          <LitButton disabled={bar >= barCount - 1} onClick={() => step(1)}>
            Next bar
          </LitButton>
        </div>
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

/** The open tab: its name, then the notes and sheet displays, or a message when the file cannot be read. */
export function TabView({ title, artist, instruments, tunings, file }: TabViewProps) {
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
  return <Player score={score} tags={tags} head={head} />;
}
