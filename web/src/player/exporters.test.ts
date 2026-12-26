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
import secondFloor from './fixtures/second-floor.alphatex?raw';
import type { Score } from './notes.ts';

alphaTab.Logger.logLevel = alphaTab.LogLevel.None;

const FIXTURES: [name: string, alphaTex: string][] = [
  ['Porch Steps (guitar, bass and a piano part without tab)', porchSteps],
  ['Four to Eight (four to eight strings)', fourToEight],
  ['Long Study (180 bars)', longStudy(180)],
  ['Second Floor (a guitar and a piano part that sound higher and lower than written)', secondFloor],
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

/**
 * What the notes are played on: each track's name, the pitches its open
 * strings sound at and its capo. A part can sound higher or lower than it is
 * written (alphaTex's `\transpose`). A Guitar Pro file has no place for that,
 * so it holds the strings as they sound, and that is what is compared.
 */
function instrumentsOf(score: Score, original: Score = score) {
  return score.tracks.map((track, t) =>
    [
      track.name,
      ...track.staves.map((staff, s) =>
        original.tracks[t].staves[s].tuning.length > 0
          ? `strings sound ${staff.tuning.map((pitch) => pitch - staff.transpositionPitch).join(' ')} capo ${staff.capo}`
          : 'no strings',
      ),
    ].join(' | '),
  );
}

/** How each staff is written: its tuning, how far it sounds from that, and the pitch each note is written at. */
function asWritten(score: Score) {
  return score.tracks.flatMap((track) =>
    track.staves.map((staff) => {
      const pitches: number[] = [];
      everyBeat(score, (beat) => {
        if (beat.voice.bar.staff === staff) {
          pitches.push(...beat.notes.map((note) => note.calculateRealValue(false, true)));
        }
      });
      return `${track.name} | tuning ${staff.tuning.join(' ')} | transposed ${staff.transpositionPitch} | ${pitches.join(' ')}`;
    }),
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

  test('a part that sounds higher or lower than it is written sounds the same', () => {
    const score = read(secondFloor);
    const firstPitch = (of: Score, track: number) => of.tracks[track].staves[0].bars[0].voices[0].beats[0].notes[0].realValue;

    // The file has what this test is about. The open sixth string is E2 (40), a capo on the first fret and two semitones up: 43.
    expect(score.tracks.map((track) => track.staves[0].transpositionPitch)).toEqual([-2, 3, 0]);
    expect(firstPitch(score, 0)).toBe(43);
    // Middle C (60), three semitones down.
    expect(firstPitch(score, 1)).toBe(57);

    const back = roundTrip(score);
    expect(firstPitch(back, 0)).toBe(43);
    expect(firstPitch(back, 1)).toBe(57);
    expect(firstPitch(back, 2)).toBe(firstPitch(score, 2));
  });

  test('a trill in a transposed part stays on its fret', () => {
    const trills = (of: Score) => {
      const frets: string[] = [];
      everyBeat(of, (beat, place) => {
        frets.push(...beat.notes.filter((note) => note.isTrill).map((note) => `${place}: fret ${note.fret} to fret ${note.trillFret}`));
      });
      return frets;
    };
    // A whole note on the sixth string, trilled between frets 3 and 5, in a part that sounds two semitones higher.
    const score = read('\\tuning (E4 B3 G3 D3 A2 E2) \\transpose 2 . 3.6{tr 5 16}.1');

    expect(score.tracks[0].staves[0].transpositionPitch).toBe(-2);
    expect(trills(score)).toEqual(['track 1 staff 1 bar 1 voice 1 beat 1: fret 3 to fret 5']);
    expect(trills(roundTrip(score))).toEqual(trills(score));
  });
});

test('an alphaTex file keeps a transposed part as it is written', () => {
  const score = read(secondFloor);
  const text = new TextDecoder().decode(format('alphatex').write(score));

  expect(text).toContain('\\transpose 2');
  expect(text).toContain('\\transpose -3');
  expect(asWritten(read(text))).toEqual(asWritten(score));
});

test('a Guitar Pro 7 file has the strings of a transposed part tuned as they sound', () => {
  const score = read(secondFloor);
  const back = readScore(format('gp7').write(score), 'gp');

  // Standard tuning, two semitones up. The capo stays a capo.
  expect(back.tracks[0].staves[0].tuning).toEqual([66, 61, 57, 52, 47, 42]);
  expect(back.tracks[0].staves[0].capo).toBe(1);
  expect(back.tracks[0].staves[0].transpositionPitch).toBe(0);
  // The bass is not transposed and keeps its tuning and its name.
  expect(back.tracks[2].staves[0].tuning).toEqual(score.tracks[2].staves[0].tuning);
  expect(back.tracks[2].staves[0].tuningName).toBe(score.tracks[2].staves[0].tuningName);
});

// The README lists these, and the menu names some of them and says alphaTex keeps them. When a later alphaTab
// keeps one in a Guitar Pro 7 file, its test fails, and the list and the menu's note have to change.
describe('a Guitar Pro 7 file changes or leaves out, and an alphaTex file keeps,', () => {
  const firstBeat = (score: Score) => score.tracks[0].staves[0].bars[0].voices[0].beats[0];
  const exported = (score: Score) => readScore(format('gp7').write(score), 'gp');
  const asAlphaTex = (score: Score) => readScore(format('alphatex').write(score), 'alphatex');

  test.each([
    ['(0 4)', [0, 4], [0, 4]],
    // alphaTab reads a bend and release with its highest point held.
    ['(0 4 0)', [0, 4, 4, 0], [0, 4, 4, 0]],
    ['(0 4 0 4)', [0, 4, 0, 4], [0, 4]],
    ['(0 4 0 4 0)', [0, 4, 0, 4, 0], undefined],
  ])('a bend of %s', (points, before, after) => {
    const bendOf = (score: Score) => firstBeat(score).notes[0].bendPoints?.map((point) => point.value);
    const score = read(`5.3{b ${points}}.1`);

    expect(bendOf(score)).toEqual(before);
    expect(bendOf(asAlphaTex(score))).toEqual(before);
    expect(bendOf(exported(score))).toEqual(after);
  });

  test.each([
    ['(0 -4)', [0, -4], [0, -4]],
    ['(0 -4 0)', [0, -4, 0], [0, -4, 0]],
    ['(0 -4 -8 0)', [0, -4, -8, 0], [0, -4, -4, 0]],
    ['(0 -4 0 -4 0)', [0, -4, 0, -4, 0], undefined],
  ])('a whammy bar move of %s', (points, before, after) => {
    const whammyOf = (score: Score) => firstBeat(score).whammyBarPoints?.map((point) => point.value);
    const score = read(`5.3.1{tb ${points}}`);

    expect(whammyOf(score)).toEqual(before);
    expect(whammyOf(asAlphaTex(score))).toEqual(before);
    expect(whammyOf(exported(score))).toEqual(after);
  });

  test('a bend grace note, which makes the notes after it late', () => {
    const startsOf = (score: Score) => score.tracks[0].staves[0].bars[0].voices[0].beats.map((beat) => beat.playbackStart);
    // Two quarter notes (960 ticks each), an eighth (480) as a bend grace note, and a half note.
    const score = read('3.3.4 3.3.4 2.3.8{gr b} 3.3.2');

    // The grace note takes its time from the half note, which otherwise starts at 1920.
    expect(startsOf(score)).toEqual([0, 960, 1920, 2160]);
    expect(startsOf(asAlphaTex(score))).toEqual([0, 960, 1920, 2160]);
    // As a full eighth note it lasts all of its 480 ticks.
    expect(startsOf(exported(score))).toEqual([0, 960, 1920, 2400]);
  });

  test('a short bar after the first, which makes the bars after it late', () => {
    const startsOf = (score: Score) => score.masterBars.map((bar) => bar.start);
    // A whole note (3840 ticks), a bar of one quarter note (960), and a whole note.
    const score = read('3.3.1 | \\ac 3.3.4 | 3.3.1');

    expect(startsOf(score)).toEqual([0, 3840, 4800]);
    expect(startsOf(asAlphaTex(score))).toEqual([0, 3840, 4800]);
    // As a full bar of 4/4 the short one lasts 3840 ticks.
    expect(startsOf(exported(score))).toEqual([0, 3840, 7680]);
  });

  test('a tempo that is not a whole number', () => {
    const tempoOf = (score: Score) => score.masterBars.flatMap((bar) => bar.tempoAutomations.map((tempo) => tempo.value));
    const score = read('\\tempo 90.5 . 3.3.1 | \\tempo 100.7 3.3.1');

    expect(tempoOf(score)).toEqual([90.5, 100.7]);
    expect(tempoOf(asAlphaTex(score))).toEqual([90.5, 100.7]);
    expect(tempoOf(exported(score))).toEqual([90, 100]);
  });

  test('the speed of a trill', () => {
    const { ThirtySecond, Sixteenth } = alphaTab.model.Duration;
    const speedOf = (score: Score) => firstBeat(score).notes[0].trillSpeed;
    const score = read('3.6{tr 5 32}.1');

    expect(speedOf(score)).toBe(ThirtySecond);
    expect(speedOf(asAlphaTex(score))).toBe(ThirtySecond);
    expect(firstBeat(exported(score)).notes[0].isTrill).toBe(true);
    expect(speedOf(exported(score))).toBe(Sixteenth);
  });

  test('a slur', () => {
    const slurredTo = (score: Score) => firstBeat(score).notes[0].slurDestination?.fret;
    const score = read('5.3{slur s1}.2 7.3{slur s1}.2');

    expect(slurredTo(score)).toBe(7);
    expect(slurredTo(asAlphaTex(score))).toBe(7);
    expect(slurredTo(exported(score))).toBeUndefined();
  });

  test('changes of volume and balance', () => {
    const { Volume, Balance } = alphaTab.model.AutomationType;
    const changesOf = (score: Score) => {
      const types: alphaTab.model.AutomationType[] = [];
      everyBeat(score, (beat) => types.push(...beat.automations.map(({ type }) => type).filter((type) => type === Volume || type === Balance)));
      return types;
    };
    const score = read('5.3.2 5.3.2{volume 8 balance 4}');

    expect(changesOf(score)).toEqual([Volume, Balance]);
    expect(changesOf(asAlphaTex(score))).toEqual([Volume, Balance]);
    expect(changesOf(exported(score))).toEqual([]);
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

test.each([
  ['Lantern Walk', lanternWalk],
  ['Second Floor, which is transposed', secondFloor],
])('exporting leaves the open tab as it was: %s', (_name, alphaTex) => {
  const score = read(alphaTex);
  const all = () => [notesOf(score), instrumentsOf(score), marksOf(score), asWritten(score)];
  const before = all();
  for (const each of EXPORT_FORMATS) {
    each.write(score);
  }
  expect(all()).toEqual(before);
});

// ---- MIDI

type MidiNote = { tick: number; pitch: number; length: number; channel: number };
/** `kind` is the event's status without its channel: 0xc0 is a program change, 0xe0 a pitch bend. */
type ChannelEvent = { tick: number; kind: number; channel: number; first: number; second: number };
type MidiFile = { format: number; ticksPerQuarter: number; tracks: MidiNote[][]; events: ChannelEvent[][]; ends: number[] };

/**
 * Reads a standard MIDI file: its header and, for each track, the notes with
 * their start, pitch and length in ticks, every event on a channel, and the
 * tick of its end mark. A track must close with that mark, with nothing after it.
 */
function readMidi(bytes: Uint8Array): MidiFile {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => new TextDecoder().decode(bytes.subarray(at, at + 4));
  expect(tag(0)).toBe('MThd');
  expect(view.getUint32(4)).toBe(6);
  const file: MidiFile = { format: view.getUint16(8), ticksPerQuarter: view.getUint16(12), tracks: [], events: [], ends: [] };
  const trackCount = view.getUint16(10);

  let at = 14;
  for (let t = 0; t < trackCount; t++) {
    expect(tag(at)).toBe('MTrk');
    const end = at + 8 + view.getUint32(at + 4);
    at += 8;
    const notes: MidiNote[] = [];
    const events: ChannelEvent[] = [];
    /** Notes that have started and not yet stopped, by channel and pitch. */
    const sounding = new Map<string, MidiNote>();
    let tick = 0;
    let status = 0;
    let ended: number | null = null;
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
      expect(ended, `track ${t + 1} has an event after its end mark`).toBeNull();
      tick += variableLength();
      // A byte under 0x80 here is data: the event repeats the status of the one before.
      if (bytes[at] & 0x80) {
        status = bytes[at++];
      }
      if (status === 0xff || status === 0xf0 || status === 0xf7) {
        // A meta event has a type byte first. Both it and a system exclusive event say how long they are.
        if (status === 0xff && bytes[at++] === 0x2f) {
          ended = tick;
        }
        const length = variableLength();
        at += length;
      } else {
        const kind = status & 0xf0;
        const channel = status & 0x0f;
        const first = bytes[at++];
        // A program change and channel pressure have one data byte, the others two.
        const second = kind === 0xc0 || kind === 0xd0 ? 0 : bytes[at++];
        events.push({ tick, kind, channel, first, second });
        const key = `${channel}:${first}`;
        if (kind === 0x90 && second > 0) {
          const note = { tick, pitch: first, length: 0, channel };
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
    expect(ended, `track ${t + 1} has no end mark`).not.toBeNull();
    file.ends.push(ended!);
    file.tracks.push(notes);
    file.events.push(events);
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

// Lantern Walk has a repeat, which a MIDI file has written out. It has its own tests.
test.each(FIXTURES.slice(0, 4))('the MIDI file of %s has every pitch at its time, one MIDI track for each track', (_name, alphaTex) => {
  const score = read(alphaTex);
  const file = readMidi(format('midi').write(score));

  expect(file.format).toBe(1);
  expect(file.tracks).toHaveLength(score.tracks.length);
  expect(file.tracks.map(startsAndPitches)).toEqual(soundedNotes(score));
});

test.each([
  ['as written', '', 43, 45],
  ['two semitones higher', '\\transpose 2', 45, 47],
  ['three semitones lower', '\\transpose -3', 40, 42],
])('a MIDI file has both pitches of a trill in a part that sounds %s', (_name, transpose, low, high) => {
  // The sixth string, open at E2 (40), trilled between frets 3 and 5.
  const [notes] = midi(`\\tuning (E4 B3 G3 D3 A2 E2) ${transpose} . 3.6{tr 5 16}.1`).tracks;

  expect(notes.length).toBeGreaterThan(2);
  expect(notes.map((note) => note.pitch)).toEqual(notes.map((_note, i) => (i % 2 === 0 ? low : high)));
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

test('a MIDI file of a tune that opens with a grace note has its bends where the bent note is', () => {
  // A whole note, bent up a tone. In the second tune a grace note comes before it, which moves the whole file later by its length.
  const plain = midi('5.3{b (0 4)}.1');
  const graced = midi('3.2.16{gr} 5.3{b (0 4)}.1');
  const bentNote = (file: MidiFile) => file.tracks[0].find((note) => note.pitch === 60)!;
  /** Each move of the pitch wheel while the bent note sounds, as ticks after the note's start and the wheel's place. */
  const bends = (file: MidiFile) => {
    const { tick, channel, length } = bentNote(file);
    return file.events[0]
      .filter((event) => event.kind === 0xe0 && event.channel === channel && event.tick >= tick && event.tick <= tick + length)
      .map((event) => `${event.tick - tick}:${event.first + (event.second << 7)}`);
  };

  expect(bentNote(plain).tick).toBe(0);
  expect(bentNote(graced).tick).toBe(120);
  // The wheel starts in the middle (8192) when the note starts and has reached its highest by the time the note ends.
  expect(bends(plain)[0]).toBe('0:8192');
  expect(bends(plain).length).toBeGreaterThan(4);
  expect(bends(graced)).toEqual(bends(plain));
  // Every move of the wheel on the note's channel is while the note sounds: none is left over after it.
  const wheel = graced.events[0].filter((event) => event.kind === 0xe0 && event.channel === bentNote(graced).channel);
  expect(wheel).toHaveLength(bends(graced).length);
  // The track ends where the bar does: a whole note after the grace note.
  expect(plain.ends).toEqual([3840]);
  expect(graced.ends).toEqual([3960]);
});

const DRUMS = 9;
/** A tab with one track for each General MIDI program given. Track 1 plays an open G string, track 2 its first fret, and so on. */
const band = (programs: number[], bars = (i: number) => `${i}.3.1`) =>
  read(programs.map((program, i) => `\\track "T${i + 1}" \\staff {tabs} \\tuning (E4 B3 G3 D3 A2 E2) \\instrument ${program} ${bars(i)}`).join('\n'));

const channelsOf = (file: MidiFile) => file.tracks.map((notes) => [...new Set(notes.map((note) => note.channel))]);

/** The program each track's notes sound with: the last one any track has set on the note's channel by then. */
function programsHeard(file: MidiFile) {
  const changes = file.events.flat().filter((event) => event.kind === 0xc0);
  return file.tracks.map((notes) => [
    ...new Set(
      notes.map(
        (note) =>
          changes
            .filter((change) => change.channel === note.channel && change.tick <= note.tick)
            .sort((a, b) => a.tick - b.tick)
            .at(-1)?.first,
      ),
    ),
  ]);
}

test('a MIDI file keeps the fifth track and its bend off the drum channel', () => {
  const programs = [24, 25, 26, 27, 33];
  const score = read(
    programs
      .map((program, i) => `\\track "T${i + 1}" \\staff {tabs} \\instrument ${program} :2 5.3${i === 4 ? '{b (0 4)}' : ''} 7.3`)
      .join('\n'),
  );
  const file = readMidi(format('midi').write(score));

  expect(file.tracks[4]).toHaveLength(2);
  expect(programsHeard(file)).toEqual(programs.map((program) => [program]));
  expect(file.events.flat().filter((event) => event.channel === DRUMS)).toEqual([]);
  // The bend moves the pitch wheel on the bent note's channel, where no other track plays.
  const bent = file.tracks[4][0].channel;
  expect(file.events[4].some((event) => event.kind === 0xe0 && event.channel === bent && event.second !== 0x40)).toBe(true);
  expect(channelsOf(file).slice(0, 4).flat()).not.toContain(bent);
});

test.each([8, 9, 10, 15])('a MIDI file of %i tracks gives each its own channel and instrument', (count) => {
  const programs = Array.from({ length: count }, (_, i) => 20 + i);
  const file = readMidi(format('midi').write(band(programs)));

  expect(programsHeard(file)).toEqual(programs.map((program) => [program]));
  const channels = channelsOf(file).flat();
  expect(channels).toHaveLength(count);
  expect(new Set(channels).size).toBe(count);
  expect(channels).not.toContain(DRUMS);
});

test('a MIDI file of more tracks than channels shares them between tracks with the same instrument', () => {
  // Fourteen instruments, the first of them on five tracks.
  const programs = [20, 20, 20, 20, ...Array.from({ length: 14 }, (_, i) => 20 + i)];
  const file = readMidi(format('midi').write(band(programs)));

  expect(programsHeard(file)).toEqual(programs.map((program) => [program]));
  expect(new Set(channelsOf(file).flat()).size).toBe(15);
  expect(channelsOf(file).flat()).not.toContain(DRUMS);
});

test('tracks that change instrument differently do not share a MIDI channel', () => {
  // Sixteen tracks start on program 20. The last changes to 40 in its second bar.
  const programs = Array.from({ length: 16 }, () => 20);
  const score = band(programs, (i) => `${i}.3.1 | ${i}.3.1${i === 15 ? ' {instrument 40}' : ''}`);
  const file = readMidi(format('midi').write(score));

  expect(programsHeard(file)).toEqual([...programs.slice(0, 15).map((program) => [program]), [20, 40]]);
});

test('drums stay on the drum channel of a MIDI file, alone, and the open tab keeps its channels', () => {
  const pitched = [24, 25, 26, 27, 33, 34];
  const score = read(
    [
      ...pitched.map((program, i) => `\\track "T${i + 1}" \\staff {tabs} \\instrument ${program} 5.3.1`),
      '\\track "Drums" \\instrument percussion \\articulation defaults "Kick (hit)".4 "Snare (hit)".4 r.2',
    ].join('\n'),
  );
  const channels = () => score.tracks.map(({ playbackInfo }) => [playbackInfo.primaryChannel, playbackInfo.secondaryChannel]);
  const before = channels();
  const file = readMidi(format('midi').write(score));

  expect(channels()).toEqual(before);
  // General MIDI: the acoustic or electric bass drum is 35 or 36, the snares 38 and 40.
  expect(file.tracks[6]).toHaveLength(2);
  expect([35, 36]).toContain(file.tracks[6][0].pitch);
  expect([38, 40]).toContain(file.tracks[6][1].pitch);
  expect(channelsOf(file)[6]).toEqual([DRUMS]);
  expect(channelsOf(file).slice(0, 6).flat()).not.toContain(DRUMS);
  expect(programsHeard(file).slice(0, 6)).toEqual(pitched.map((program) => [program]));
});
