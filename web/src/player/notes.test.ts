import * as alphaTab from '@coderline/alphatab';
import { expect, test } from 'vitest';
import { readScore, TabFileError } from './engine.ts';
import fourToEight from './fixtures/four-to-eight.alphatex?raw';
import { longStudy } from './fixtures/long-study.ts';
import porchSteps from './fixtures/porch-steps.alphatex?raw';
import { barMoments, momentAt, momentInWords, notesUnderCursor, trackInfos } from './notes.ts';

// alphaTab reports a file it cannot read on the console; the tests that feed it one expect that.
alphaTab.Logger.logLevel = alphaTab.LogLevel.None;

const text = (alphaTex: string) => new TextEncoder().encode(alphaTex);
const porch = () => readScore(text(porchSteps), 'alphatex');

/** The same music as a Guitar Pro 7 file. */
function asGuitarPro(alphaTex: string) {
  return new alphaTab.exporter.Gp7Exporter().export(readScore(text(alphaTex), 'alphatex'), new alphaTab.Settings());
}

function frets(score: alphaTab.model.Score, track: number, bar: number) {
  return barMoments(score, track, bar).map((moment) =>
    moment.notes.map((note) => `${note.string}:${note.dead ? 'x' : note.fret}`).join(' '),
  );
}

test('a file with several tracks lists each with its strings from the highest down', () => {
  const tracks = trackInfos(porch());

  expect(tracks.map((track) => track.name)).toEqual(['Guitar', 'Bass', 'Keys']);
  expect(tracks[0].strings.map((string) => `${string.number} ${string.note}`)).toEqual([
    '1 E',
    '2 B',
    '3 G',
    '4 D',
    '5 A',
    '6 E',
  ]);
  expect(tracks[1].strings.map((string) => string.note)).toEqual(['G', 'D', 'A', 'E']);
});

test('a track the file has no tab for has no strings and no notes to show', () => {
  const score = porch();

  expect(trackInfos(score)[2].strings).toEqual([]);
  expect(barMoments(score, 2, 0)).toEqual([]);
});

test('a bar gives its notes in playing order, with strings counted from the highest', () => {
  const moments = barMoments(porch(), 0, 0);

  // Eight eighth notes: the low E string is string 6, as the tab is written.
  expect(frets(porch(), 0, 0)).toEqual(['6:0', '5:2', '4:2', '5:2', '6:0', '5:2', '4:4', '5:2']);
  expect(new Set(moments.map((moment) => moment.length)).size).toBe(1);
});

test('the notes of a chord share one moment, and a muted note is marked', () => {
  expect(frets(porch(), 0, 2)).toEqual(['3:0 4:2 5:2 6:0', '3:0 4:2 5:2 6:0', '5:x', '4:x', '3:0 4:0 5:2 6:3']);
});

test('a moment is as long as the time to the next one, and a rest is a moment with no notes', () => {
  // Bass, bar 3: a half note, a quarter rest, a quarter note.
  const moments = barMoments(porch(), 1, 2);

  expect(moments.map((moment) => moment.notes.length)).toEqual([1, 0, 1]);
  expect(moments[0].length).toBe(2 * moments[1].length);
  expect(moments[1].length).toBe(moments[2].length);
});

test('grace notes before the first beat of a bar come before it, each as its own moment', () => {
  const score = readScore(text('3.3{gr} 5.3.4 7.3 8.3 10.3 | 2.3{gr} 4.3{gr} 5.3.4 7.3 8.3 10.3'), 'alphatex');

  expect(frets(score, 0, 0)).toEqual(['3:3', '3:5', '3:7', '3:8', '3:10']);
  expect(frets(score, 0, 1)).toEqual(['3:2', '3:4', '3:5', '3:7', '3:8', '3:10']);
  for (const bar of [0, 1]) {
    expect(barMoments(score, 0, bar).every((moment) => moment.length > 0)).toBe(true);
  }
});

test('an empty bar has no notes', () => {
  expect(barMoments(porch(), 0, 3).flatMap((moment) => moment.notes)).toEqual([]);
});

test('a bar with a repeat sign has the notes of the bar or the two bars it repeats', () => {
  const score = readScore(
    text(`3.3.4 5.3 7.3 8.3 | 1.2.2 3.2 |
      \\simile firstofdouble r.1 | \\simile secondofdouble r.1 | \\simile simple r.1 |
      3.4.1 | \\simile simple r.1 | \\simile simple r.1`),
    'alphatex',
  );
  const first = ['3:3', '3:5', '3:7', '3:8'];
  const second = ['2:1', '2:3'];

  // A two-bar sign repeats the two bars before it, and a simple one after it repeats the second of them.
  expect([2, 3, 4].map((bar) => frets(score, 0, bar))).toEqual([first, second, second]);
  expect(barMoments(score, 0, 3)).toEqual(barMoments(score, 0, 1));
  // A simple sign after another goes back to the bar that is written out.
  expect([6, 7].map((bar) => frets(score, 0, bar))).toEqual([['4:3'], ['4:3']]);
});

test('a repeat sign with nothing before it to repeat leaves the bar as written', () => {
  const score = readScore(text('\\simile simple 3.3.1 | \\simile secondofdouble 5.3.1'), 'alphatex');

  expect([0, 1].map((bar) => frets(score, 0, bar))).toEqual([['3:3'], ['3:5']]);
});

test('a note held over from the one before is marked as tied', () => {
  const [chord, held] = barMoments(porch(), 0, 7);

  expect(chord.notes.every((note) => !note.tied)).toBe(true);
  expect(held.notes).toEqual([{ string: 6, fret: 0, dead: false, tied: true }]);
});

test('instruments with four to eight strings keep their own string count and tuning', () => {
  const score = readScore(text(fourToEight), 'alphatex');
  const tracks = trackInfos(score);

  expect(tracks.map((track) => track.strings.length)).toEqual([4, 5, 7, 8]);
  // A ukulele's fourth string is tuned above its third.
  expect(tracks[0].strings.map((string) => string.note)).toEqual(['A', 'E', 'C', 'G']);
  expect(tracks[1].strings.at(-1)).toEqual({ number: 5, note: 'B', midi: 23 });
  expect(tracks[3].strings.at(-1)).toEqual({ number: 8, note: 'F#', midi: 30 });
  expect(frets(score, 3, 0)[0]).toBe('8:0');
  expect(frets(score, 3, 3)).toEqual(['1:0 2:0 3:0 4:0 5:1 6:2 7:2 8:0']);
});

test('a track gives the pitch of each open string, its capo and the highest fret it plays', () => {
  const tracks = trackInfos(porch());

  // E4 B3 G3 D3 A2 E2, and G2 D2 A1 E1.
  expect(tracks[0].strings.map((string) => string.midi)).toEqual([64, 59, 55, 50, 45, 40]);
  expect(tracks[1].strings.map((string) => string.midi)).toEqual([43, 38, 33, 28]);
  expect(tracks.map((track) => track.highestFret)).toEqual([12, 4, 0]);
  expect(tracks.map((track) => track.capo)).toEqual([0, 0, 0]);

  const capoed = readScore(text('\\capo 2 3.3.4 5.3 7.3 8.3'), 'alphatex');
  expect(trackInfos(capoed)[0]).toMatchObject({ capo: 2, highestFret: 8 });
});

/** The beat of a track's first voice at a place in a bar. */
function beatAt(score: alphaTab.model.Score, track: number, bar: number, beat: number, voice = 0) {
  return score.tracks[track].staves[0].bars[bar].voices[voice].beats[beat];
}

const places = (notes: ReturnType<typeof notesUnderCursor>) =>
  notes.map((note) => `${note.string}:${note.dead ? 'x' : note.fret}${note.tied ? ' held' : ''}`);

test('the notes under the cursor are those of its beat, from the highest string down', () => {
  const score = porch();

  expect(places(notesUnderCursor(beatAt(score, 0, 0, 0)))).toEqual(['6:0']);
  expect(places(notesUnderCursor(beatAt(score, 0, 0, 6)))).toEqual(['4:4']);
  // A chord, a muted note, and a note held over from the chord before it.
  expect(places(notesUnderCursor(beatAt(score, 0, 2, 0)))).toEqual(['3:0', '4:2', '5:2', '6:0']);
  expect(places(notesUnderCursor(beatAt(score, 0, 2, 2)))).toEqual(['5:x']);
  expect(places(notesUnderCursor(beatAt(score, 0, 7, 1)))).toEqual(['6:0 held']);
  // The bass has four strings, so its lowest is string 4.
  expect(places(notesUnderCursor(beatAt(score, 1, 0, 4)))).toEqual(['4:3']);
});

test('a rest, and a track with no tab, have no notes under the cursor', () => {
  const score = porch();

  expect(notesUnderCursor(beatAt(score, 0, 3, 0))).toEqual([]);
  expect(notesUnderCursor(beatAt(score, 1, 2, 1))).toEqual([]);
  expect(notesUnderCursor(beatAt(score, 2, 0, 0))).toEqual([]);
});

test('a note of another voice that is still sounding is under the cursor too, as held', () => {
  // A whole note on the lowest string under four quarter notes on the highest.
  const score = readScore(text('\\voice :1 3.6 \\voice :4 0.1 2.1 3.1 5.1'), 'alphatex');

  expect(places(notesUnderCursor(beatAt(score, 0, 0, 0, 1)))).toEqual(['1:0', '6:3']);
  expect(places(notesUnderCursor(beatAt(score, 0, 0, 2, 1)))).toEqual(['1:3', '6:3 held']);
  expect(places(notesUnderCursor(beatAt(score, 0, 0, 0, 0)))).toEqual(['1:0', '6:3']);
});

test('with swing, a note of another voice is under the cursor from when it is played, not from where it is written', () => {
  // Swung eighth notes on the lowest string, over sixteenth notes on the highest, which are played as written.
  // The second eighth is written at tick 480, where the third sixteenth starts, and played from 640.
  const score = readScore(
    text(
      '\\tf triplet-8th \\voice :8 3.6 5.6 3.6 5.6 3.6 5.6 3.6 5.6 ' +
        '\\voice :16 0.1 1.1 2.1 3.1 0.1 1.1 2.1 3.1 0.1 1.1 2.1 3.1 0.1 1.1 2.1 3.1',
    ),
    'alphatex',
  );
  const generator = new alphaTab.midi.MidiFileGenerator(
    score,
    new alphaTab.Settings(),
    new alphaTab.midi.AlphaSynthMidiFileHandler(new alphaTab.midi.MidiFile()),
  );
  generator.generate();
  const times = generator.tickLookup;

  // On the third sixteenth, at tick 480, the first eighth still sounds.
  expect(places(notesUnderCursor(beatAt(score, 0, 0, 2, 1), times))).toEqual(['1:2', '6:3 held']);
  // On the second eighth, from tick 640, the third sixteenth is held until 720.
  expect(places(notesUnderCursor(beatAt(score, 0, 0, 1, 0), times))).toEqual(['1:2 held', '6:5']);
  // The fourth sixteenth, at 720, is struck over the second eighth.
  expect(places(notesUnderCursor(beatAt(score, 0, 0, 3, 1), times))).toEqual(['1:3', '6:5 held']);

  // Until the played times are known, a beat counts as played where it is written.
  expect(places(notesUnderCursor(beatAt(score, 0, 0, 2, 1)))).toEqual(['1:2', '6:5']);
});

test('a long file keeps every bar, and a bar past the end has nothing', () => {
  const score = readScore(text(longStudy(180)), 'alphatex');

  expect(score.masterBars.length).toBe(180);
  expect(barMoments(score, 0, 179).length).toBeGreaterThan(0);
  expect(barMoments(score, 0, 180)).toEqual([]);
});

test('a Guitar Pro file gives the same notes as the text it was made from', () => {
  const fromGuitarPro = readScore(asGuitarPro(porchSteps), 'gp');

  expect(trackInfos(fromGuitarPro).map((track) => track.strings.length)).toEqual([6, 4, 0]);
  for (const bar of [0, 2, 4, 7]) {
    expect(frets(fromGuitarPro, 0, bar)).toEqual(frets(porch(), 0, bar));
    expect(frets(fromGuitarPro, 1, bar)).toEqual(frets(porch(), 1, bar));
  }
});

test('a file read without knowing its format is recognised from its bytes', () => {
  expect(readScore(asGuitarPro(porchSteps), null).title).toBe('Porch Steps');
});

test('a short alphaTex text is read when the format is known', () => {
  // Left to guess, alphaTab's binary readers give up on a text this short.
  const score = readScore(text('\uFEFF\\title "Two" \n 3.3.4 5.3.4 |'), 'alphatex');

  expect(score.title).toBe('Two');
  expect(frets(score, 0, 0)).toEqual(['3:3', '3:5']);
});

test('a damaged file is refused with one kind of error', () => {
  const guitarPro = asGuitarPro(porchSteps);

  expect(() => readScore(guitarPro.slice(0, 700), 'gp')).toThrow(TabFileError);
  expect(() => readScore(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]), 'gp5')).toThrow(TabFileError);
  expect(() => readScore(new Uint8Array(), 'musicxml')).toThrow(TabFileError);
  expect(() => readScore(text('\\title "Broken" \n 3.3.4 | zz.9.q |'), 'alphatex')).toThrow(TabFileError);
});

test('a moment is put into words for a screen reader', () => {
  expect(
    momentInWords({
      start: 0,
      played: 0,
      length: 480,
      notes: [
        { string: 4, fret: 2, dead: false, tied: false },
        { string: 5, fret: 0, dead: true, tied: false },
        { string: 6, fret: 3, dead: false, tied: true },
      ],
    }),
  ).toBe('string 4 fret 2, string 5 muted, string 6 fret 3 held');
});

test('each moment says when it starts, counted from the start of its bar', () => {
  // Bass, bar 3: a half note, a quarter rest, a quarter note. alphaTab counts 960 ticks to a quarter note.
  expect(barMoments(porch(), 1, 2).map((moment) => moment.start)).toEqual([0, 1920, 2880]);
});

test('the moment being played is the last one that has started', () => {
  const moments = barMoments(porch(), 1, 2);

  expect(momentAt(moments, 0)).toBe(0);
  expect(momentAt(moments, 1919)).toBe(0);
  expect(momentAt(moments, 1920)).toBe(1);
  expect(momentAt(moments, 3839)).toBe(2);
});

test('before a grace note that leads into a bar, the moment being played is that grace note', () => {
  const score = readScore(text('3.3{gr} 5.3.4 7.3 8.3 10.3 |'), 'alphatex');
  const moments = barMoments(score, 0, 0);

  expect(moments[0].start).toBeLessThan(0);
  expect(momentAt(moments, moments[0].start - 10)).toBe(0);
  expect(momentAt(moments, 0)).toBe(1);
});

test('with swing, a moment is played when alphaTab plays it, which is later than it is written', () => {
  // Eighth notes with a triplet feel: the second of each pair is played a third of a beat late.
  const score = readScore(text('\\tf triplet-8th 3.3.8 5.3 7.3 8.3 3.3 5.3 7.3 8.3 |'), 'alphatex');
  const generator = new alphaTab.midi.MidiFileGenerator(
    score,
    new alphaTab.Settings(),
    new alphaTab.midi.AlphaSynthMidiFileHandler(new alphaTab.midi.MidiFile()),
  );
  generator.generate();

  const written = barMoments(score, 0, 0);
  expect(written.map((moment) => moment.played)).toEqual([0, 480, 960, 1440, 1920, 2400, 2880, 3360]);

  const moments = barMoments(score, 0, 0, generator.tickLookup);
  expect(moments.map((moment) => moment.played)).toEqual([0, 640, 960, 1600, 1920, 2560, 2880, 3520]);
  // Each is still drawn where it is written.
  expect(moments.map((moment) => [moment.start, moment.length])).toEqual(written.map((moment) => [moment.start, moment.length]));

  // At tick 500 the first note still sounds, although the second is written at 480.
  expect(momentAt(moments, 500)).toBe(0);
  expect(momentAt(moments, 640)).toBe(1);
});

test('with swing, a bar with a repeat sign is played at the times of the bar it repeats', () => {
  const score = readScore(
    text('\\tf triplet-8th 3.3.8 5.3 7.3 8.3 3.3 5.3 7.3 8.3 | \\simile simple r.1'),
    'alphatex',
  );
  const generator = new alphaTab.midi.MidiFileGenerator(
    score,
    new alphaTab.Settings(),
    new alphaTab.midi.AlphaSynthMidiFileHandler(new alphaTab.midi.MidiFile()),
  );
  generator.generate();

  const repeated = barMoments(score, 0, 1, generator.tickLookup);
  expect(repeated.map((moment) => moment.played)).toEqual([0, 640, 960, 1600, 1920, 2560, 2880, 3520]);
  expect(repeated).toEqual(barMoments(score, 0, 0, generator.tickLookup));
});

test('a bar the file does not have has no moment being played', () => {
  expect(momentAt([], 0)).toBe(-1);
});
