// Round trips: export a tab, read the file again, compare the notes. Guitar
// Pro and alphaTex files are read back by the reader the app opens tabs with.
// alphaTab reads no MIDI, so a small reader for standard MIDI files is here.
import * as alphaTab from '@coderline/alphatab';
import { describe, expect, test } from 'vitest';
import { readScore } from './engine.ts';
import { EXPORT_FORMATS } from './exporters.ts';
import fourToEight from './fixtures/four-to-eight.alphatex?raw';
import lanternWalk from './fixtures/lantern-walk.alphatex?raw';
import { longStudy } from './fixtures/long-study.ts';
import porchSteps from './fixtures/porch-steps.alphatex?raw';
import type { Score } from './notes.ts';

alphaTab.Logger.logLevel = alphaTab.LogLevel.None;

const FIXTURES: [name: string, alphaTex: string][] = [
  ['Porch Steps (guitar, bass and a piano part without tab)', porchSteps],
  ['Four to Eight (four to eight strings)', fourToEight],
  ['Long Study (180 bars)', longStudy(180)],
  ['Lantern Walk (playing marks, a repeat, a change of time)', lanternWalk],
];

const read = (alphaTex: string) => readScore(new TextEncoder().encode(alphaTex), 'alphatex');
const format = (id: string) => EXPORT_FORMATS.find((each) => each.id === id)!;
/** The name the API gives a file of each format, which tells the app's reader what it is reading. */
const READ_AS: Record<string, string> = { gp7: 'gp', alphatex: 'alphatex' };

function everyBeat(score: Score, visit: (beat: alphaTab.model.Beat, place: string) => void) {
  score.tracks.forEach((track, t) =>
    track.staves.forEach((staff, s) =>
      staff.bars.forEach((bar, b) =>
        bar.voices.forEach((voice, v) =>
          voice.beats.forEach((beat, i) => {
            if (!beat.isEmpty) {
              visit(beat, `track ${t + 1} staff ${s + 1} bar ${b + 1} voice ${v + 1} beat ${i + 1}`);
            }
          }),
        ),
      ),
    ),
  );
}

/**
 * Every beat of a score: where it is, how long it is as written and as played,
 * and its notes with their string, fret and pitch. `original` says which
 * staves have strings: a Guitar Pro file gives a piano part strings as well,
 * so a part without them is compared by pitch alone.
 */
function notesOf(score: Score, original: Score = score) {
  const lines: string[] = [];
  everyBeat(score, (beat, place) => {
    const staff = beat.voice.bar.staff;
    const fretted = original.tracks[staff.track.index].staves[staff.index].tuning.length > 0;
    const notes = beat.notes
      .map((note) => (fretted ? `string ${note.string} fret ${note.fret} pitch ${note.realValue}` : `pitch ${note.realValue}`))
      .sort();
    lines.push(
      [
        place,
        `length 1/${beat.duration} dots ${beat.dots} tuplet ${beat.tupletNumerator}:${beat.tupletDenominator}`,
        `starts ${beat.playbackStart} lasts ${beat.playbackDuration}`,
        beat.isRest ? 'rest' : notes.join(', '),
      ].join(' | '),
    );
  });
  return lines;
}

/** What the notes are played on: each track's name, tuning and capo. */
function instrumentsOf(score: Score, original: Score = score) {
  return score.tracks.map((track, t) =>
    [
      track.name,
      ...track.staves.map((staff, s) =>
        original.tracks[t].staves[s].tuning.length > 0 ? `tuning ${staff.tuning.join(' ')} capo ${staff.capo}` : 'no strings',
      ),
    ].join(' | '),
  );
}

/** The marks on the notes and the bars. */
function marksOf(score: Score) {
  const lines: string[] = [];
  everyBeat(score, (beat, place) => {
    const marks = [
      beat.graceType !== alphaTab.model.GraceType.None && 'grace',
      ...beat.notes.flatMap((note) => [
        note.isDead && 'dead',
        note.isGhost && 'ghost',
        note.isPalmMute && 'palm mute',
        note.isLetRing && 'let ring',
        note.isStaccato && 'staccato',
        note.isHammerPullOrigin && 'hammer-on',
        note.isTieDestination && 'tied',
        note.slideOutType !== alphaTab.model.SlideOutType.None && `slide ${note.slideOutType}`,
        note.vibrato !== alphaTab.model.VibratoType.None && `vibrato ${note.vibrato}`,
        note.harmonicType !== alphaTab.model.HarmonicType.None && `harmonic ${note.harmonicType}`,
        note.accentuated !== alphaTab.model.AccentuationType.None && `accent ${note.accentuated}`,
        note.hasBend && `bend ${note.bendPoints!.map((point) => point.value).join(' ')}`,
      ]),
    ].filter(Boolean);
    if (marks.length > 0) {
      lines.push(`${place}: ${marks.join(', ')}`);
    }
  });
  score.masterBars.forEach((bar, i) => {
    lines.push(
      [
        `bar ${i + 1}`,
        `${bar.timeSignatureNumerator}/${bar.timeSignatureDenominator}`,
        bar.isRepeatStart && 'repeat opens',
        bar.repeatCount > 0 && `repeat closes, played ${bar.repeatCount} times`,
        bar.alternateEndings > 0 && `endings ${bar.alternateEndings}`,
        bar.section && `section ${bar.section.text}`,
        ...(bar.tempoAutomations ?? []).map((tempo) => `tempo ${tempo.value}`),
      ]
        .filter(Boolean)
        .join(' | '),
    );
  });
  return lines;
}

describe.each(['gp7', 'alphatex'])('a %s file read again', (id) => {
  const roundTrip = (score: Score) => readScore(format(id).write(score), READ_AS[id]);

  test.each(FIXTURES)('%s has the same notes, strings, frets and lengths', (_name, alphaTex) => {
    const score = read(alphaTex);
    const back = roundTrip(score);

    expect(back.title).toBe(score.title);
    expect(back.masterBars.length).toBe(score.masterBars.length);
    expect(instrumentsOf(back, score)).toEqual(instrumentsOf(score));
    expect(notesOf(back, score)).toEqual(notesOf(score));
  });

  test('keeps the playing marks, the repeat and the changes of time and tempo', () => {
    const score = read(lanternWalk);
    const marks = marksOf(score);

    // The file has what this test is about.
    for (const mark of ['palm mute', 'hammer-on', 'slide', 'vibrato', 'bend', 'ghost', 'harmonic', 'let ring', 'dead', 'grace', 'tied']) {
      expect(marks.some((line) => line.includes(mark)), mark).toBe(true);
    }
    expect(marks).toContain('bar 3 | 4/4 | repeat closes, played 2 times | endings 1');
    expect(marks).toContain('bar 5 | 3/4 | section Walk | tempo 80');

    expect(marksOf(roundTrip(score))).toEqual(marks);
  });
});

test('a Guitar Pro 7 file is a zip archive, as Guitar Pro 7 writes them', () => {
  const bytes = format('gp7').write(read(porchSteps));
  expect(new TextDecoder().decode(bytes.slice(0, 2))).toBe('PK');
});

test('an alphaTex file is text that names the tab and its tracks', () => {
  const text = new TextDecoder().decode(format('alphatex').write(read(porchSteps)));
  expect(text).toContain('\\title "Porch Steps"');
  expect(text).toContain('"Guitar"');
  expect(text).toContain('"Bass"');
  expect(text).toContain('"Keys"');
});

test('exporting leaves the open tab as it was', () => {
  const score = read(lanternWalk);
  const before = [notesOf(score), instrumentsOf(score), marksOf(score)];
  for (const each of EXPORT_FORMATS) {
    each.write(score);
  }
  expect([notesOf(score), instrumentsOf(score), marksOf(score)]).toEqual(before);
});

// ---- MIDI

type MidiNote = { tick: number; pitch: number; length: number };
type MidiFile = { format: number; ticksPerQuarter: number; tracks: MidiNote[][] };

/** Reads a standard MIDI file: its header and, for each track, the notes with their start, pitch and length in ticks. */
function readMidi(bytes: Uint8Array): MidiFile {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => new TextDecoder().decode(bytes.subarray(at, at + 4));
  expect(tag(0)).toBe('MThd');
  expect(view.getUint32(4)).toBe(6);
  const file: MidiFile = { format: view.getUint16(8), ticksPerQuarter: view.getUint16(12), tracks: [] };
  const trackCount = view.getUint16(10);

  let at = 14;
  for (let t = 0; t < trackCount; t++) {
    expect(tag(at)).toBe('MTrk');
    const end = at + 8 + view.getUint32(at + 4);
    at += 8;
    const notes: MidiNote[] = [];
    /** Notes that have started and not yet stopped, by channel and pitch. */
    const sounding = new Map<string, MidiNote>();
    let tick = 0;
    let status = 0;
    const variableLength = () => {
      let value = 0;
      let byte: number;
      do {
        byte = bytes[at++];
        value = (value << 7) | (byte & 0x7f);
      } while (byte & 0x80);
      return value;
    };
    while (at < end) {
      tick += variableLength();
      // A byte under 0x80 here is data: the event repeats the status of the one before.
      if (bytes[at] & 0x80) {
        status = bytes[at++];
      }
      if (status === 0xff || status === 0xf0 || status === 0xf7) {
        // A meta event has a type byte first. Both it and a system exclusive event say how long they are.
        at += status === 0xff ? 1 : 0;
        const length = variableLength();
        at += length;
      } else {
        const kind = status & 0xf0;
        const channel = status & 0x0f;
        const first = bytes[at++];
        // A program change and channel pressure have one data byte, the others two.
        const second = kind === 0xc0 || kind === 0xd0 ? 0 : bytes[at++];
        const key = `${channel}:${first}`;
        if (kind === 0x90 && second > 0) {
          const note = { tick, pitch: first, length: 0 };
          notes.push(note);
          sounding.set(key, note);
        } else if (kind === 0x80 || kind === 0x90) {
          const note = sounding.get(key);
          if (note) {
            note.length = tick - note.tick;
            sounding.delete(key);
          }
        }
      }
    }
    expect(at).toBe(end);
    expect(sounding.size).toBe(0);
    file.tracks.push(notes);
  }
  expect(at).toBe(bytes.length);
  return file;
}

const startsAndPitches = (notes: MidiNote[]) =>
  notes.map((note) => `${note.tick}:${note.pitch}`).sort((a, b) => parseInt(a) - parseInt(b) || a.localeCompare(b));

/** The start and pitch of every note a score sounds, track by track, for a score that is played straight through. */
function soundedNotes(score: Score) {
  const tracks: string[][] = score.tracks.map(() => []);
  everyBeat(score, (beat) => {
    for (const note of beat.notes) {
      // A tied note goes on sounding. It is not struck again.
      if (!note.isTieDestination) {
        tracks[beat.voice.bar.staff.track.index].push(`${beat.absolutePlaybackStart}:${note.realValue}`);
      }
    }
  });
  return tracks.map((notes) => notes.sort((a, b) => parseInt(a) - parseInt(b) || a.localeCompare(b)));
}

const midi = (alphaTex: string) => readMidi(format('midi').write(read(alphaTex)));

test('a MIDI file has the pitches at the times they are written at', () => {
  // Standard tuning at 960 ticks to a quarter note: two quarters, an eighth, an eighth rest, a chord, then a half note.
  const file = midi('\\tempo 120 . :4 0.6 2.5 :8 2.4 r :4 (0.3 0.2) | 3.6.2 r.2');

  expect(file.ticksPerQuarter).toBe(960);
  expect(file.tracks).toHaveLength(1);
  expect(startsAndPitches(file.tracks[0])).toEqual(['0:40', '960:47', '1920:52', '2880:55', '2880:59', '3840:43']);
  // No note runs past the start of the next one on its string, and the half note is the longest.
  const lengths = file.tracks[0].map((note) => note.length);
  expect(lengths.every((length) => length > 0)).toBe(true);
  expect(lengths[0]).toBeLessThanOrEqual(960);
  expect(Math.max(...lengths)).toBe(lengths.at(-1));
  expect(lengths.at(-1)).toBeGreaterThan(960);
  expect(lengths.at(-1)).toBeLessThanOrEqual(1920);
});

test.each(FIXTURES.slice(0, 3))('the MIDI file of %s has every pitch at its time, one MIDI track for each track', (_name, alphaTex) => {
  const score = read(alphaTex);
  const file = readMidi(format('midi').write(score));

  expect(file.format).toBe(1);
  expect(file.tracks).toHaveLength(score.tracks.length);
  expect(file.tracks.map(startsAndPitches)).toEqual(soundedNotes(score));
});

test('a MIDI file has a tied note once and the capo in its pitches', () => {
  const file = midi(lanternWalk);
  // The bass ends on an open E held over two bars of three beats: one note, not two.
  const lastBass = file.tracks[1].at(-1)!;
  expect(lastBass.pitch).toBe(28);
  expect(lastBass.length).toBeGreaterThan(2880);
  // The lead's first note is the open sixth string, tuned to D and raised two frets by the capo.
  expect(file.tracks[0][0]).toMatchObject({ tick: 0, pitch: 40 });
});

test('a MIDI file has a repeat written out', () => {
  const file = midi(lanternWalk);
  // The bass plays four quarter notes in bar 1. Bars 1 to 3 are played, then bars 1 and 2 again, then bar 4.
  const barOne = ['0:28', '960:28', '1920:31', '2880:33'];
  const again = barOne.map((note) => `${parseInt(note) + 3 * 3840}:${note.split(':')[1]}`);
  const bass = startsAndPitches(file.tracks[1]);
  expect(bass.slice(0, 4)).toEqual(barOne);
  expect(bass).toEqual(expect.arrayContaining(again));
  // Eight bars are written, eleven are heard: 6 bars of 4/4 and 4 of 3/4 before the last one starts.
  expect(parseInt(bass.at(-1)!)).toBe(6 * 3840 + 2 * 2880);
});
