import { describe, expect, test } from 'vitest';
import { findFingering, type Beat, type Fingering } from './pathFinder.ts';
import { openPitches, pitchAt, tunings, type Tuning } from './tunings.ts';

function tuning(id: string) {
  const found = tunings.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`No tuning ${id}`);
  return found;
}

const guitar = tuning('guitar-6-standard');
const dropD = tuning('guitar-6-drop-d');
const ukulele = tuning('ukulele-soprano-standard');

/** Chords as frets from the bottom tab line to the top one, x for a string that is not played. */
function shape(fingering: Fingering, { strings }: Tuning) {
  return strings
    .map((_, index) => fingering.find((position) => position?.string === index + 1)?.fret ?? 'x')
    .reverse()
    .join(' ');
}

/** Single notes as string:fret. */
function line(fingerings: Fingering[]) {
  return fingerings.map(([position]) => (position ? `${position.string}:${position.fret}` : 'marked')).join(' ');
}

/** The notes in every order. */
function orders(notes: number[]): number[][] {
  if (notes.length < 2) return [notes];
  return notes.flatMap((note, index) => orders(notes.toSpliced(index, 1)).map((rest) => [note, ...rest]));
}

const melody = (...notes: number[]): Beat[] => notes.map((note) => [note]);

/** Every fingered note sounds its pitch, on the neck, and no string plays two notes at once. */
function expectRightPitches(beats: readonly Beat[], fingerings: Fingering[], on: Tuning, capo = 0) {
  expect(fingerings.map(({ length }) => length)).toEqual(beats.map(({ length }) => length));
  fingerings.forEach((fingering, beat) => {
    const played = fingering.filter((position) => position !== undefined);
    expect(new Set(played.map(({ string }) => string)).size).toBe(played.length);
    fingering.forEach((position, note) => {
      if (!position) return;
      expect(pitchAt(on, position, capo)).toBe(beats[beat][note]);
      expect(position.fret + capo).toBeLessThanOrEqual(on.frets);
    });
  });
}

describe('chords', () => {
  test.each([
    ['open E', [40, 47, 52, 56, 59, 64], '0 2 2 1 0 0'],
    ['open A', [45, 52, 57, 61, 64], 'x 0 2 2 2 0'],
    ['open A minor', [45, 52, 57, 60, 64], 'x 0 2 2 1 0'],
    ['open C', [48, 52, 55, 60, 64], 'x 3 2 0 1 0'],
    ['open D', [50, 57, 62, 66], 'x x 0 2 3 2'],
    ['open G', [43, 47, 50, 55, 59, 67], '3 2 0 0 0 3'],
    ['E shape barre at 1', [41, 48, 53, 57, 60, 65], '1 3 3 2 1 1'],
    ['E shape barre at 5', [45, 52, 57, 61, 64, 69], '5 7 7 6 5 5'],
    ['E shape barre at 10', [50, 57, 62, 66, 69, 74], '10 12 12 11 10 10'],
    ['A shape barre at 3', [48, 55, 60, 64, 67], 'x 3 5 5 5 3'],
    ['B minor barre at 2', [47, 54, 59, 62, 66], 'x 2 4 4 3 2'],
    ['C minor barre at 3', [48, 55, 60, 63, 67], 'x 3 5 5 4 3'],
    ['F# minor barre at 2', [42, 49, 54, 57, 61, 66], '2 4 4 2 2 2'],
    ['B flat minor barre at 1', [46, 53, 58, 61, 65], 'x 1 3 3 2 1'],
    ['E9 with a ring finger barre', [40, 52, 56, 62, 66, 71], '0 7 6 7 7 7'],
    ['G9 with a ring finger barre', [43, 48, 52, 58, 62, 67], '3 3 2 3 3 3'],
    ['C9 with a ring finger barre', [48, 52, 58, 62, 67], 'x 3 2 3 3 3'],
    ['ring finger barre above an index finger note', [40, 50, 57, 62, 66, 71], '0 5 7 7 7 7'],
    ['G13 with an index and a little finger barre', [43, 50, 53, 59, 64, 69], '3 5 3 4 5 5'],
    ['F13 with an index and a little finger barre', [41, 48, 51, 57, 62, 67], '1 3 1 2 3 3'],
    ['C6/9 with an index and a ring finger barre', [48, 52, 57, 62, 67], 'x 3 2 2 3 3'],
    ['an index finger barre that stops short of an open string', [42, 45, 52, 57, 61, 66], '2 0 2 2 2 2'],
    // 2 5 0 4 2 2 has lower frets, but needs a barre that stops short.
    ['a shape without a short barre where there is one', [42, 50, 50, 59, 61, 66], '2 5 0 6 0 2'],
    ['G5 power chord', [43, 50, 55], '3 5 5 x x x'],
    ['C5 power chord', [48, 55, 60], 'x 3 5 5 x x'],
    ['open A5 with skipped strings', [45, 52, 64], 'x 0 2 x x 0'],
    ['open E minor with skipped strings', [40, 55, 59, 64], '0 x x 0 0 0'],
    ['open E with two skipped strings', [40, 56, 59, 64], '0 x x 1 0 0'],
    ['open E with one skipped string', [40, 52, 56, 59, 64], '0 x 2 1 0 0'],
    ['open A minor with a skipped string', [45, 52, 60, 64], 'x 0 2 x 1 0'],
    ['two notes with skipped strings between them', [43, 55], '3 x x 0 x x'],
  ])('guitar %s', (_, notes, expected) => {
    expect(shape(findFingering([notes], guitar)[0], guitar)).toBe(expected);
  });

  test('power chords keep one hand shape through a riff', () => {
    const fingerings = findFingering([[43, 50, 55], [46, 53, 58], [48, 55, 60]], guitar);
    expect(fingerings.map((fingering) => shape(fingering, guitar))).toEqual([
      '3 5 5 x x x',
      'x 1 3 3 x x',
      'x 3 5 5 x x',
    ]);
  });

  test('a drop D power chord lies on one fret', () => {
    expect(shape(findFingering([[43, 50, 55]], dropD)[0], dropD)).toBe('5 5 5 x x x');
  });

  test('a picked pattern over an open chord stays in open position', () => {
    const repeats = Array.from({ length: 4 }, () => [[45, 52, 64], [57], [60]]).flat();
    const fingerings = findFingering(repeats, guitar);
    expect(fingerings.map((fingering) => shape(fingering, guitar))).toEqual(
      Array(4).fill(['x 0 2 x x 0', 'x x x 2 x x', 'x x x 5 x x']).flat(),
    );
  });

  test.each([
    ['C', [67, 60, 64, 72], '0 0 0 3'],
    ['F', [69, 60, 65, 69], '2 0 1 0'],
    ['G', [67, 62, 67, 71], '0 2 3 2'],
    ['A minor', [69, 60, 64, 69], '2 0 0 0'],
  ])('ukulele %s', (_, notes, expected) => {
    expect(shape(findFingering([notes], ukulele)[0], ukulele)).toBe(expected);
  });

  test.each([
    ['B7', [69, 63, 66, 71], '2 3 2 2'],
    ['A#7', [68, 62, 65, 70], '1 2 1 1'],
    ['C', [67, 60, 64, 72], '0 0 0 3'],
    ['a chord with the same note twice', [69, 60, 65, 69], '2 0 1 0'],
  ])('ukulele %s has one shape in any order of its notes', (_, notes, expected) => {
    const beats = orders(notes);
    const fingerings = beats.map((beat) => findFingering([beat], ukulele)[0]);
    expect(new Set(fingerings.map((fingering) => shape(fingering, ukulele)))).toEqual(new Set([expected]));
    expectRightPitches(beats, fingerings, ukulele);
  });

  test('a chord repeated in another order does not move the hand', () => {
    const fingerings = findFingering([[63, 66, 69, 71], [71, 69, 66, 63]], ukulele);
    expect(fingerings.map((fingering) => shape(fingering, ukulele))).toEqual(['2 3 2 2', '2 3 2 2']);
  });

  test('a chord after a high note stays high on the neck', () => {
    const bMinor = [47, 54, 59, 62, 66];
    const [, ...chords] = findFingering([[81], bMinor, bMinor, bMinor], guitar);
    expect(chords.map((fingering) => shape(fingering, guitar))).toEqual(Array(3).fill('7 9 9 7 7 x'));
  });

  test('positions follow the order of the notes', () => {
    const [low, high] = findFingering([[40, 64]], guitar)[0];
    expect(findFingering([[64, 40]], guitar)[0]).toEqual([high, low]);
  });
});

describe('melodies', () => {
  test('C major in open position', () => {
    expect(line(findFingering(melody(48, 50, 52, 53, 55, 57, 59, 60), guitar))).toBe('5:3 4:0 4:2 4:3 3:0 3:2 2:0 2:1');
  });

  test('two octaves of B major stay in one position', () => {
    const scale = melody(47, 49, 51, 52, 54, 56, 58, 59, 61, 63, 64, 66, 68, 70, 71);
    expect(line(findFingering(scale, guitar))).toBe('6:7 6:9 5:6 5:7 5:9 4:6 4:8 4:9 3:6 3:8 3:9 2:7 2:9 1:6 1:7');
  });

  test('later notes decide where the first one is played', () => {
    expect(line(findFingering(melody(64), guitar))).toBe('1:0');
    expect(line(findFingering(melody(64, 72, 76, 79), guitar))).not.toMatch(/^1:0/);
  });

  test('ukulele C major does not jump to the high G string', () => {
    expect(line(findFingering(melody(60, 62, 64, 65, 67, 69, 71, 72), ukulele))).toBe('3:0 3:2 2:0 2:1 2:3 1:0 1:2 1:3');
  });

  test('ukulele picking pattern uses the high G string', () => {
    expect(line(findFingering(melody(67, 60, 64, 72, 64, 60, 67), ukulele))).toBe('4:0 3:0 2:0 1:3 2:0 3:0 4:0');
  });
});

describe('notes that cannot be played', () => {
  test('a note out of range is marked and the rest of its chord is still fingered', () => {
    expect(findFingering([[30, 64]], guitar)).toEqual([[undefined, { string: 1, fret: 0 }]]);
  });

  test.each([
    ['two notes on the only string that has them', [40, 41]],
    ['a stretch no hand can make', [41, 64 + 15]],
    ['more notes than strings', [45, 50, 52, 55, 57, 59, 64]],
    ['a pitch between two frets', [60.5]],
  ])('%s: marked', (_, notes) => {
    expect(findFingering([notes], guitar)).toEqual([notes.map(() => undefined)]);
  });

  test('five fretted notes are marked when a barre would stop an open string', () => {
    // The only voicing within reach is 1 0 3 3 3 1: a barre at 1 crosses the open string 5.
    const [fingering] = findFingering([[41, 45, 53, 58, 62, 65]], guitar);
    expect(fingering).toEqual(Array(6).fill(undefined));
  });

  test('rests and marked beats keep their place', () => {
    expect(line(findFingering([[64], [], [20], [65]], guitar))).toBe('1:0 marked marked 1:1');
    expect(findFingering([[64], []], guitar)[1]).toEqual([]);
  });

  test('the capo shortens the neck and moves the open strings', () => {
    expect(findFingering([[66], [86], [87]], guitar, 2)).toEqual([
      [{ string: 1, fret: 0 }],
      [{ string: 1, fret: 20 }],
      [undefined],
    ]);
    // The open first string now sounds F#, so F has to come from the second.
    expect(findFingering([[65]], guitar, 2)).toEqual([[{ string: 2, fret: 4 }]]);
  });
});

/** Repeatable whole numbers below `limit`. */
function numbers(seed: number) {
  return (limit: number) => (seed = (seed * 48271) % 2147483647) % limit;
}

/** Chords spread over the whole range and a little past it, so that some are marked. */
function randomBeats(on: Tuning, count: number): Beat[] {
  const below = numbers(7);
  const open = openPitches(on);
  const lowest = Math.min(...open) - 2;
  const range = Math.max(...open) + on.frets + 2 - lowest;
  return Array.from({ length: count }, () =>
    Array.from({ length: below(open.length + 1) }, () => lowest + below(range)),
  );
}

test.each(tunings.map((on) => [on.id, on] as const))('every position on %s sounds the right pitch', (_, on) => {
  for (const capo of [0, 3]) {
    const beats = randomBeats(on, 300);
    const fingerings = findFingering(beats, on, capo);
    expectRightPitches(beats, fingerings, on, capo);
    expect(fingerings.flat()).toContainEqual(expect.objectContaining({ string: expect.any(Number) }));
  }
});

test('5,000 different beats finish in a few seconds', () => {
  const beats = randomBeats(tuning('guitar-7-standard'), 5000);
  const start = performance.now();
  findFingering(beats, tuning('guitar-7-standard'));
  expect(performance.now() - start).toBeLessThan(3000);
});
