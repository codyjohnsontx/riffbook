import * as alphaTab from '@coderline/alphatab';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { StrictMode, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { TabFile } from '../app/api.ts';
import { readScore } from './engine.ts';
import type { Sheet } from './engine.ts';
import porchSteps from './fixtures/porch-steps.alphatex?raw';
import { DEFAULT_PRACTICE } from './practice.ts';
import { savePractice } from './practiceStore.ts';
import { SheetDisplay } from './SheetDisplay.tsx';
import type { Transport } from './SheetDisplay.tsx';
import { TabView } from './TabView.tsx';

alphaTab.Logger.logLevel = alphaTab.LogLevel.None;

// alphaTab cannot draw or play in the test environment, so each sheet is a
// stand-in that records what it was asked for. Reading the file is alphaTab's own.
function standIn() {
  return {
    showTrack: vi.fn<Sheet['showTrack']>(),
    barRect: vi.fn<Sheet['barRect']>(() => null),
    barAt: vi.fn<Sheet['barAt']>(() => null),
    play: vi.fn<Sheet['play']>(),
    pause: vi.fn<Sheet['pause']>(),
    seekBar: vi.fn<Sheet['seekBar']>(),
    restart: vi.fn<Sheet['restart']>(),
    setPractice: vi.fn<Sheet['setPractice']>(),
    loadSound: vi.fn<Sheet['loadSound']>(),
    destroy: vi.fn<Sheet['destroy']>(),
  };
}
/** Every sheet that was made, in order. */
const sheets: ReturnType<typeof standIn>[] = [];
const createSheet = vi.hoisted(() => vi.fn());
vi.mock('./engine.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./engine.ts')>()),
  createSheet,
}));

// Porch Steps: three tracks, eight bars.
const file: TabFile = { bytes: new TextEncoder().encode(porchSteps), format: 'alphatex' };

const key = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const barCount = () => document.querySelector('.bar-count')!.textContent;

/**
 * Holds the making of the sheet back. React shows the screen first and makes the sheet a moment
 * later, so a key can be pressed in between. `press` runs in that moment every time: after the
 * screen below is first shown, and before anything React does afterwards.
 */
function BeforeTheSheet({ press, children }: { press: () => void; children: ReactNode }) {
  const pressed = useRef(false);
  useLayoutEffect(() => {
    if (pressed.current) {
      return;
    }
    pressed.current = true;
    expect(createSheet).not.toHaveBeenCalled();
    press();
    expect(createSheet).not.toHaveBeenCalled();
  });
  return children;
}

const pressNextBar = () => key('Next bar').click();

beforeEach(() => {
  createSheet.mockImplementation(() => {
    const made = standIn();
    sheets.push(made);
    return made;
  });
  // The test environment has no IndexedDB of its own. Each test gets an empty one.
  vi.stubGlobal('indexedDB', new IDBFactory());
});

afterEach(() => {
  sheets.length = 0;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test('Next bar pressed before the sheet is made sends the player there once it is', () => {
  render(
    <BeforeTheSheet press={pressNextBar}>
      <TabView title="Porch Steps" file={file} tabId="tab-a" />
    </BeforeTheSheet>,
  );

  expect(barCount()).toBe('Bar 2 of 8');
  expect(sheets).toHaveLength(1);
  // The player cannot be sent anywhere before its sounds are ready. It keeps the bar until then (engine.test.ts).
  expect(sheets[0].seekBar.mock.calls).toEqual([[1]]);
});

test('a visitor, whose tab keeps no settings, gets the same', () => {
  render(
    <BeforeTheSheet press={pressNextBar}>
      <TabView title="Porch Steps" file={file} />
    </BeforeTheSheet>,
  );

  expect(barCount()).toBe('Bar 2 of 8');
  expect(sheets[0].seekBar.mock.calls).toEqual([[1]]);
});

test('Next bar pressed again once the sheet is made goes on from the bar chosen before it', () => {
  render(
    <BeforeTheSheet press={pressNextBar}>
      <TabView title="Porch Steps" file={file} tabId="tab-a" />
    </BeforeTheSheet>,
  );
  fireEvent.click(key('Next bar'));

  expect(barCount()).toBe('Bar 3 of 8');
  expect(sheets[0].seekBar).toHaveBeenLastCalledWith(2);
});

test('Prev bar pressed once the sheet is made takes back the bar chosen before it', () => {
  render(
    <BeforeTheSheet press={pressNextBar}>
      <TabView title="Porch Steps" file={file} tabId="tab-a" />
    </BeforeTheSheet>,
  );
  fireEvent.click(key('Prev bar'));

  expect(barCount()).toBe('Bar 1 of 8');
  expect(sheets[0].seekBar).toHaveBeenLastCalledWith(0);
});

test('the bar is kept where React makes the sheet twice, as it does in development', () => {
  render(
    <StrictMode>
      <BeforeTheSheet press={pressNextBar}>
        <TabView title="Porch Steps" file={file} tabId="tab-a" />
      </BeforeTheSheet>
    </StrictMode>,
  );

  expect(barCount()).toBe('Bar 2 of 8');
  expect(sheets).toHaveLength(2);
  expect(sheets[0].destroy).toHaveBeenCalled();
  expect(sheets[1].destroy).not.toHaveBeenCalled();
  expect(sheets[1].seekBar.mock.calls).toEqual([[1]]);
});

// The keys of the screen reach the player through the sheet display, which takes a bar by its number.
function SentToBar({ bar }: { bar: number }) {
  const [score] = useState(() => readScore(file.bytes, file.format));
  const transport = useRef<Transport>(null);
  return (
    <BeforeTheSheet press={() => transport.current!.seekBar(bar)}>
      <SheetDisplay
        ref={transport}
        score={score}
        trackIndex={0}
        bar={bar}
        autoScroll
        choices={1}
        onPickBar={() => {}}
        practice={DEFAULT_PRACTICE}
        loop={null}
        events={{
          onSound() {},
          onPlaying() {},
          onPosition() {},
          onTimes() {},
          onHeld() {},
          onTempo() {},
          onCountIn() {},
          onCursor() {},
        }}
        hidden={false}
      />
    </BeforeTheSheet>
  );
}

test('a bar chosen by its number before the sheet is made is kept', () => {
  render(<SentToBar bar={5} />);

  expect(sheets[0].seekBar.mock.calls).toEqual([[5]]);
});

// The app gives each open tab a screen of its own (TabScreen.tsx), as the key does here.
function TwoSongs() {
  const [song, setSong] = useState('tab-a');
  return (
    <BeforeTheSheet
      press={() => {
        pressNextBar();
        setSong('tab-b');
      }}
    >
      <TabView key={song} title={song} file={file} tabId={song} />
    </BeforeTheSheet>
  );
}

test('another song opened before the sheet is made starts at its own first bar', () => {
  render(<TwoSongs />);

  expect(screen.getByRole('heading', { name: 'tab-b' })).toBeDefined();
  expect(barCount()).toBe('Bar 1 of 8');
  expect(sheets).toHaveLength(2);
  expect(sheets[0].destroy).toHaveBeenCalled();
  expect(sheets[1].seekBar).not.toHaveBeenCalled();
});

test('another song opened before the sheet is made starts at its saved place', async () => {
  await savePractice('tab-b', { ...DEFAULT_PRACTICE, loop: { from: 2, to: 3 } });
  render(<TwoSongs />);

  // What the device kept for the song arrives a moment after it opens.
  await waitFor(() => expect(barCount()).toBe('Bar 3 of 8'));
  expect(sheets).toHaveLength(2);
  expect(sheets[1].seekBar).not.toHaveBeenCalled();
  expect(sheets[1].setPractice).toHaveBeenLastCalledWith(expect.objectContaining({ loop: { from: 2, to: 3 } }));
});
