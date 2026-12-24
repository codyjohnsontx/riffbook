import { describe, expect, test } from 'vitest';
import { flipString, openPitches, pitchAt, tunings } from './tunings.ts';

// MIDI note numbers written out by hand, top tab line first. Middle C is 60.
const expected: [id: string, frets: number, open: number[]][] = [
  ['guitar-6-standard', 22, [64, 59, 55, 50, 45, 40]],
  ['guitar-6-half-step-down', 22, [63, 58, 54, 49, 44, 39]],
  ['guitar-6-drop-d', 22, [64, 59, 55, 50, 45, 38]],
  ['guitar-6-dadgad', 22, [62, 57, 55, 50, 45, 38]],
  ['guitar-6-open-g', 22, [62, 59, 55, 50, 43, 38]],
  ['guitar-6-open-d', 22, [62, 57, 54, 50, 45, 38]],
  ['guitar-7-standard', 24, [64, 59, 55, 50, 45, 40, 35]],
  ['bass-4-standard', 20, [43, 38, 33, 28]],
  ['bass-5-standard', 24, [43, 38, 33, 28, 23]],
  ['ukulele-soprano-standard', 12, [69, 64, 60, 67]],
  ['ukulele-tenor-standard', 18, [69, 64, 60, 67]],
  ['ukulele-baritone-standard', 18, [64, 59, 55, 50]],
];

function tuning(id: string) {
  const found = tunings.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`No tuning ${id}`);
  return found;
}

test('the table holds exactly the expected presets', () => {
  expect(tunings.map(({ id }) => id)).toEqual(expected.map(([id]) => id));
});

test.each(expected)('%s has %i frets and the right open strings', (id, frets, open) => {
  expect(tuning(id).frets).toBe(frets);
  expect(openPitches(tuning(id))).toEqual(open);
});

describe('pitchAt', () => {
  test.each([
    { id: 'guitar-6-standard', string: 1, fret: 0, capo: 0, midi: 64 }, // E4
    { id: 'guitar-6-standard', string: 5, fret: 3, capo: 0, midi: 48 }, // C3
    { id: 'guitar-6-standard', string: 2, fret: 1, capo: 0, midi: 60 }, // middle C
    { id: 'guitar-6-standard', string: 6, fret: 3, capo: 2, midi: 45 }, // A2
    { id: 'guitar-6-standard', string: 1, fret: 22, capo: 0, midi: 86 }, // D6
    { id: 'bass-5-standard', string: 5, fret: 1, capo: 0, midi: 24 }, // C1
    { id: 'ukulele-soprano-standard', string: 4, fret: 2, capo: 0, midi: 69 }, // A4, same as open string 1
    { id: 'ukulele-soprano-standard', string: 3, fret: 0, capo: 0, midi: 60 }, // middle C
  ])('$id string $string fret $fret capo $capo is $midi', ({ id, string, fret, capo, midi }) => {
    expect(pitchAt(tuning(id), { string, fret }, capo)).toBe(midi);
  });

  test.each([
    { id: 'guitar-6-standard', string: 1, fret: 24, capo: 0, midi: 88 }, // E6
    { id: 'guitar-6-standard', string: 1, fret: 21, capo: 2, midi: 87 }, // D#6
    { id: 'ukulele-soprano-standard', string: 1, fret: 13, capo: 0, midi: 82 }, // A#5
  ])('past the typical neck, $id string $string fret $fret capo $capo is $midi', ({ id, string, fret, capo, midi }) => {
    expect(pitchAt(tuning(id), { string, fret }, capo)).toBe(midi);
  });

  test.each([
    { string: 0, fret: 0, capo: 0 },
    { string: 5, fret: 0, capo: 0 },
    { string: 1, fret: -1, capo: 0 },
    { string: 1, fret: 0.5, capo: 0 },
    { string: 1, fret: 2, capo: -1 },
    { string: 1, fret: Number.NaN, capo: 0 },
  ])('soprano ukulele has no string $string fret $fret capo $capo', ({ string, fret, capo }) => {
    expect(pitchAt(tuning('ukulele-soprano-standard'), { string, fret }, capo)).toBeUndefined();
  });
});

describe('flipString', () => {
  test.each([
    ['guitar-6-standard', 1, 6],
    ['guitar-6-standard', 6, 1],
    ['guitar-7-standard', 7, 1],
    ['bass-4-standard', 2, 3],
    // The high G is the bottom line, so alphaTab calls it string 1 although it is not the lowest.
    ['ukulele-soprano-standard', 4, 1],
  ])('%s string %i is %i from the other side', (id, string, flipped) => {
    expect(flipString(tuning(id), string)).toBe(flipped);
    expect(flipString(tuning(id), flipped)).toBe(string);
  });
});
