import * as alphaTab from '@coderline/alphatab';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { readScore } from './engine.ts';
import type { ExportFormat } from './exporters.ts';
import { EXPORT_FORMATS } from './exporters.ts';
import { ExportMenu } from './ExportMenu.tsx';
import porchSteps from './fixtures/porch-steps.alphatex?raw';
import type { Score } from './notes.ts';
import { TabView } from './TabView.tsx';

alphaTab.Logger.logLevel = alphaTab.LogLevel.None;

// alphaTab cannot draw in the test environment, so the sheet is a stand-in. Reading and exporting are alphaTab's own.
vi.mock('./engine.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./engine.ts')>()),
  createSheet: () => ({ showTrack() {}, barRect: () => null, barAt: () => null, destroy() {} }),
}));

const bytes = (alphaTex: string) => new TextEncoder().encode(alphaTex);
const score: Score = readScore(bytes(porchSteps), 'alphatex');
/** Stands in for the browser's download and keeps what it was given. */
const save = vi.fn<(bytes: Uint8Array, name: string, mime: string) => void>();

beforeEach(() => {
  save.mockReset();
});

function show(title = 'Porch Steps', formats?: ExportFormat[]) {
  render(
    <>
      <ExportMenu score={score} title={title} formats={formats} save={save} />
      <button type="button">Elsewhere</button>
    </>,
  );
}

const exportKey = () => screen.getByRole('button', { name: 'Export' });
const formatKeys = () => within(screen.getByRole('group', { name: 'Export formats' })).getAllByRole('button');
const formatKey = (name: string) => screen.getByRole('button', { name });
const isOpen = () => screen.queryByRole('group', { name: 'Export formats' }) !== null;
/** The words a screen reader reads after a key's name. */
const about = (key: HTMLElement) => document.getElementById(key.getAttribute('aria-describedby')!)!.textContent;

test('the formats are not offered until the Export key is pressed', () => {
  show();

  expect(isOpen()).toBe(false);
  expect(exportKey().getAttribute('aria-expanded')).toBe('false');

  fireEvent.click(exportKey());
  expect(exportKey().getAttribute('aria-expanded')).toBe('true');
  expect(exportKey().getAttribute('aria-controls')).toBe(screen.getByRole('group', { name: 'Export formats' }).id);
  expect(formatKeys().map((key) => key.textContent)).toEqual(['Guitar Pro 7', 'alphaTex', 'MIDI']);

  fireEvent.click(exportKey());
  expect(isOpen()).toBe(false);
});

test('each format says what its file is, and MIDI says what it loses', () => {
  show();
  fireEvent.click(exportKey());

  expect(about(formatKey('Guitar Pro 7'))).toBe('The whole tab. .gp');
  expect(about(formatKey('alphaTex'))).toBe('The whole tab, as text. .alphatex');
  expect(about(formatKey('MIDI'))).toBe('Sound only. .midLoses strings, frets and tab marks. Repeats are written out.');
  // Only a format that loses something says so.
  expect(screen.getAllByText(/loses/i)).toHaveLength(1);
});

test.each([
  ['Guitar Pro 7', 'Porch Steps.gp', 'application/octet-stream', 'gp'],
  ['alphaTex', 'Porch Steps.alphatex', 'text/plain;charset=utf-8', 'alphatex'],
])('choosing %s downloads the tab as %s', (name, fileName, mime, readAs) => {
  show();
  fireEvent.click(exportKey());
  fireEvent.click(formatKey(name));

  expect(save).toHaveBeenCalledTimes(1);
  const [file, savedAs, type] = save.mock.calls[0];
  expect(savedAs).toBe(fileName);
  expect(type).toBe(mime);
  // The file is the open tab: read again, it has the same tracks and bars.
  const back = readScore(file, readAs);
  expect(back.title).toBe('Porch Steps');
  expect(back.tracks.map((track) => track.name)).toEqual(['Guitar', 'Bass', 'Keys']);
  expect(back.masterBars).toHaveLength(8);
});

test('choosing MIDI downloads a MIDI file', () => {
  show();
  fireEvent.click(exportKey());
  fireEvent.click(formatKey('MIDI'));

  const [file, savedAs, type] = save.mock.calls[0];
  expect(savedAs).toBe('Porch Steps.mid');
  expect(type).toBe('audio/midi');
  expect(new TextDecoder().decode(file.slice(0, 4))).toBe('MThd');
});

test('after an export the list closes, the keyboard is back on the Export key and a screen reader is told', () => {
  show();
  expect(screen.getByRole('status').textContent).toBe('');

  fireEvent.click(exportKey());
  fireEvent.click(formatKey('alphaTex'));

  expect(isOpen()).toBe(false);
  expect(document.activeElement).toBe(exportKey());
  expect(screen.getByRole('status').textContent).toBe('Exported Porch Steps.alphatex');

  // Opening the list again takes the old news away.
  fireEvent.click(exportKey());
  expect(screen.getByRole('status').textContent).toBe('');
});

test('the file is named after the tab, without what a file name cannot hold', () => {
  show('AC/DC: "Riff" <live>?');
  fireEvent.click(exportKey());
  fireEvent.click(formatKey('Guitar Pro 7'));

  expect(save.mock.calls[0][1]).toBe('AC-DC- Riff live.gp');
});

test('Escape closes the list and puts the keyboard back on the Export key', () => {
  show();
  fireEvent.click(exportKey());
  formatKey('MIDI').focus();

  fireEvent.keyDown(formatKey('MIDI'), { key: 'Escape' });

  expect(isOpen()).toBe(false);
  expect(document.activeElement).toBe(exportKey());
  expect(save).not.toHaveBeenCalled();
});

test('Escape is left to the rest of the page while the list is closed', () => {
  const onKeyDown = vi.fn();
  render(
    <div onKeyDown={onKeyDown}>
      <ExportMenu score={score} title="Porch Steps" save={save} />
    </div>,
  );

  fireEvent.keyDown(exportKey(), { key: 'Escape' });
  expect(onKeyDown).toHaveBeenCalledTimes(1);

  fireEvent.click(exportKey());
  fireEvent.keyDown(exportKey(), { key: 'Escape' });
  expect(onKeyDown).toHaveBeenCalledTimes(1);
});

test('a press anywhere else closes the list', () => {
  show();
  fireEvent.click(exportKey());

  fireEvent.pointerDown(formatKey('MIDI'));
  expect(isOpen()).toBe(true);

  fireEvent.pointerDown(screen.getByRole('button', { name: 'Elsewhere' }));
  expect(isOpen()).toBe(false);
});

test('the keyboard moving on past the list closes it, and moving inside it does not', () => {
  show();
  fireEvent.click(exportKey());

  fireEvent.blur(exportKey(), { relatedTarget: formatKey('Guitar Pro 7') });
  expect(isOpen()).toBe(true);

  fireEvent.blur(formatKey('MIDI'), { relatedTarget: screen.getByRole('button', { name: 'Elsewhere' }) });
  expect(isOpen()).toBe(false);
});

test('a file that cannot be made is said, the list stays open and another format still works', () => {
  const broken: ExportFormat = {
    id: 'broken',
    name: 'Broken',
    extension: 'bad',
    mime: 'application/octet-stream',
    about: 'Never works.',
    write: () => {
      throw new Error('no');
    },
  };
  show('Porch Steps', [broken, ...EXPORT_FORMATS]);
  fireEvent.click(exportKey());

  fireEvent.click(formatKey('Broken'));
  expect(screen.getByRole('alert').textContent).toBe('Riffbook could not make the Broken file.');
  expect(isOpen()).toBe(true);
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByRole('status').textContent).toBe('');

  fireEvent.click(formatKey('MIDI'));
  expect(save).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a download the browser refuses is said in the same way', () => {
  save.mockImplementation(() => {
    throw new Error('refused');
  });
  show();
  fireEvent.click(exportKey());
  fireEvent.click(formatKey('MIDI'));

  expect(screen.getByRole('alert').textContent).toBe('Riffbook could not make the MIDI file.');
  expect(isOpen()).toBe(true);
});

test('one more entry in the list of formats is one more key on the menu', () => {
  const musicXml: ExportFormat = {
    id: 'musicxml',
    name: 'MusicXML',
    extension: 'musicxml',
    mime: 'application/vnd.recordare.musicxml+xml',
    about: 'For notation programs.',
    loses: 'Loses some playing marks.',
    write: () => bytes('<score-partwise/>'),
  };
  show('Porch Steps', [...EXPORT_FORMATS, musicXml]);
  fireEvent.click(exportKey());

  expect(formatKeys().map((key) => key.textContent)).toEqual(['Guitar Pro 7', 'alphaTex', 'MIDI', 'MusicXML']);
  expect(about(formatKey('MusicXML'))).toBe('For notation programs. .musicxmlLoses some playing marks.');

  fireEvent.click(formatKey('MusicXML'));
  const [file, savedAs, type] = save.mock.calls[0];
  expect(new TextDecoder().decode(file)).toBe('<score-partwise/>');
  expect(savedAs).toBe('Porch Steps.musicxml');
  expect(type).toBe('application/vnd.recordare.musicxml+xml');
});

test('the Export key is in the header of an open tab, beside its name', () => {
  render(<TabView title="Porch Steps" artist="Riffbook fixtures" file={{ bytes: bytes(porchSteps), format: 'alphatex' }} />);

  const header = screen.getByRole('heading', { name: 'Porch Steps' }).closest('header')!;
  expect(within(header).getByRole('button', { name: 'Export' })).toBeDefined();
});

test('a file that cannot be read has nothing to export', () => {
  render(<TabView title="Damaged" file={{ bytes: bytes('not a tab {'), format: 'alphatex' }} />);

  expect(screen.getByRole('alert').textContent).toContain('could not be read');
  expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
});
