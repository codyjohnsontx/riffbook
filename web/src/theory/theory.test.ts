// Checks the note and fret arithmetic against answers known without this
// code: the open strings of a guitar, the usual pentatonic and blues boxes,
// the C major scale in open position, and the open chord shapes of any
// beginner's chord chart. The same checks are made on a bass, a ukulele and a
// seven-string guitar.
import { describe, expect, test } from 'vitest';
import { chordShape, knownChords, sharedPlaces } from './chords.ts';
import { midiAt, parsePitchClass, STANDARD_GUITAR } from './pitch.ts';
import type { Tuning } from './pitch.ts';
import { scaleShape } from './scales.ts';
import { namedShape, shapeInWords } from './shapes.ts';

const GUITAR = STANDARD_GUITAR;
/** G2 D2 A1 E1. */
const BASS: Tuning = [43, 38, 33, 28];
/** A4 E4 C4 G4: the fourth string is higher than the third. */
const UKULELE: Tuning = [69, 64, 60, 67];
/** A guitar with a low B under the six strings. */
const SEVEN_STRING: Tuning = [64, 59, 55, 50, 45, 40, 35];
/** A guitar with its lowest string a tone down. */
const DROPPED_D: Tuning = [64, 59, 55, 50, 45, 38];

/** The frets of each string, from the lowest string to the highest: "5,8 5,7 5,7 5,7 5,8 5,8". */
function layout(strings: number, notes: { string: number; fret: number }[]) {
  return Array.from({ length: strings }, (_, i) => strings - i)
    .map((string) =>
      notes
        .filter((note) => note.string === string)
        .map((note) => note.fret)
        .sort((a, b) => a - b)
        .join(','),
    )
    .join(' ');
}

describe('notes', () => {
  test('the open strings of a guitar are E2 A2 D3 G3 B3 E4', () => {
    expect([6, 5, 4, 3, 2, 1].map((string) => midiAt(GUITAR, string, 0))).toEqual([40, 45, 50, 55, 59, 64]);
  });

  test('well-known places are found', () => {
    // The fifth fret of the low E is the pitch of the A string.
    expect(midiAt(GUITAR, 6, 5)).toBe(45);
    expect(midiAt(GUITAR, 5, 5)).toBe(50);
    // The one pair of strings tuned a major third apart.
    expect(midiAt(GUITAR, 3, 4)).toBe(59);
    // Middle C.
    expect(midiAt(GUITAR, 2, 1)).toBe(60);
    // An octave above the open string.
    expect(midiAt(GUITAR, 1, 12)).toBe(76);
    expect(midiAt(GUITAR, 5, 0)).toBe(45);
  });

  test('other instruments have their own strings', () => {
    expect([4, 3, 2, 1].map((string) => midiAt(BASS, string, 0))).toEqual([28, 33, 38, 43]);
    expect([4, 3, 2, 1].map((string) => midiAt(UKULELE, string, 0))).toEqual([67, 60, 64, 69]);
    expect(midiAt(SEVEN_STRING, 7, 0)).toBe(35);
    // The fifth fret of a bass's E string is its A string.
    expect(midiAt(BASS, 4, 5)).toBe(midiAt(BASS, 3, 0));
  });

  test('places that do not exist are refused', () => {
    expect(midiAt(GUITAR, 0, 3)).toBeNull();
    expect(midiAt(GUITAR, 7, 3)).toBeNull();
    expect(midiAt(GUITAR, 3, -1)).toBeNull();
    expect(midiAt(GUITAR, 3, 2.5)).toBeNull();
    expect(midiAt(BASS, 5, 0)).toBeNull();
    expect(midiAt(SEVEN_STRING, 7, 3)).toBe(38);
  });

  test('note names are read with sharps and flats', () => {
    expect(parsePitchClass('A')).toBe(9);
    expect(parsePitchClass('Bb')).toBe(10);
    expect(parsePitchClass('f#')).toBe(6);
    expect(parsePitchClass('Cb')).toBe(11);
    expect(parsePitchClass('H')).toBeNull();
    expect(parsePitchClass('')).toBeNull();
  });
});

describe('scales', () => {
  const frets = (tuning: Tuning, root: string, kind: string, position: number | null) => {
    const scale = scaleShape(tuning, root, kind, position);
    if (!scale.ok) {
      throw new Error(scale.message);
    }
    return layout(tuning.length, scale.notes);
  };

  test('A minor pentatonic at the fifth fret is the first box', () => {
    expect(frets(GUITAR, 'A', 'minor pentatonic', 5)).toBe('5,8 5,7 5,7 5,7 5,8 5,8');
  });

  test('A minor pentatonic at the seventh fret is the second box', () => {
    expect(frets(GUITAR, 'A', 'minor pentatonic', 7)).toBe('8,10 7,10 7,10 7,9 8,10 8,10');
  });

  test('E minor pentatonic in open position', () => {
    expect(frets(GUITAR, 'E', 'minor pentatonic', 0)).toBe('0,3 0,2 0,2 0,2 0,3 0,3');
  });

  test('C major in open position', () => {
    expect(frets(GUITAR, 'C', 'major', 0)).toBe('0,1,3 0,2,3 0,2,3 0,2 0,1,3 0,1,3');
  });

  test('A blues at the fifth fret is the pentatonic box and the flat fifth', () => {
    expect(frets(GUITAR, 'A', 'blues', 5)).toBe('5,8 5,6,7 5,7 5,7,8 5,8 5,8');
  });

  test('C major pentatonic has the frets of A minor pentatonic', () => {
    expect(frets(GUITAR, 'C', 'major pentatonic', 5)).toBe(frets(GUITAR, 'A', 'minor pentatonic', 5));
  });

  test('without a position a scale runs from the open strings to fret 12', () => {
    expect(frets(GUITAR, 'A', 'minor pentatonic', null)).toBe(
      '0,3,5,8,10,12 0,3,5,7,10,12 0,2,5,7,10,12 0,2,5,7,9,12 1,3,5,8,10 0,3,5,8,10,12',
    );
  });

  test('a bass has the lowest four strings of the guitar boxes', () => {
    expect(frets(BASS, 'A', 'minor pentatonic', 5)).toBe('5,8 5,7 5,7 5,7');
    expect(frets(BASS, 'E', 'minor pentatonic', 0)).toBe('0,3 0,2 0,2 0,2');
  });

  test('a ukulele plays C major in open position on all four strings', () => {
    expect(frets(UKULELE, 'C', 'major', 0)).toBe('0,2 0,2 0,1,3 0,2,3');
  });

  test('a seven-string guitar adds its low B under the box', () => {
    expect(frets(SEVEN_STRING, 'A', 'minor pentatonic', 5)).toBe('5,8 5,8 5,7 5,7 5,7 5,8 5,8');
  });

  test('roots are marked and notes are named', () => {
    const scale = scaleShape(GUITAR, 'A', 'minor pentatonic', 5);
    if (!scale.ok) {
      throw new Error(scale.message);
    }
    expect(scale.notes.filter((note) => note.isRoot).map((note) => `${note.string}:${note.fret}`)).toEqual([
      '6:5',
      '4:7',
      '1:5',
    ]);
    expect([...new Set(scale.notes.map((note) => note.name))].sort()).toEqual(['A', 'C', 'D', 'E', 'G']);
  });

  test('a key with flats is spelled with flats', () => {
    const scale = scaleShape(GUITAR, 'Bb', 'major', 0);
    if (!scale.ok) {
      throw new Error(scale.message);
    }
    expect([...new Set(scale.notes.map((note) => note.name))].sort()).toEqual(['A', 'Bb', 'C', 'D', 'Eb', 'F', 'G']);
  });

  test.each([
    ['C', ['C', 'Eb', 'F', 'Gb', 'G', 'Bb']],
    ['D', ['D', 'F', 'G', 'Ab', 'A', 'C']],
    ['E', ['E', 'G', 'A', 'Bb', 'B', 'D']],
    ['F', ['F', 'Ab', 'Bb', 'B', 'C', 'Eb']],
    ['G', ['G', 'Bb', 'C', 'Db', 'D', 'F']],
    ['A', ['A', 'C', 'D', 'Eb', 'E', 'G']],
    ['B', ['B', 'D', 'E', 'F', 'F#', 'A']],
  ])('%s blues is spelled for its key', (root, names) => {
    const scale = scaleShape(GUITAR, root, 'blues', null);
    if (!scale.ok) {
      throw new Error(scale.message);
    }
    expect([...new Set(scale.notes.map((note) => note.name))].sort()).toEqual(names.toSorted());
  });

  test('an unknown scale, note or position is answered with a message', () => {
    expect(scaleShape(GUITAR, 'A', 'bebop', 5)).toMatchObject({
      ok: false,
      message: 'Unknown scale "bebop". Riffbook knows: major, natural minor, major pentatonic, minor pentatonic, blues.',
    });
    expect(scaleShape(GUITAR, 'H', 'major', 0)).toMatchObject({
      ok: false,
      message: expect.stringContaining('not a note name'),
    });
    expect(scaleShape(GUITAR, 'A', 'major', 40)).toMatchObject({
      ok: false,
      message: expect.stringContaining('Position 40'),
    });
    expect(scaleShape(GUITAR, 'A', 'major', 2.5)).toMatchObject({ ok: false });
  });
});

describe('chords', () => {
  const shape = (name: string) => {
    const chord = chordShape(GUITAR, name);
    if (!chord.ok) {
      throw new Error(chord.message);
    }
    return chord.frets.map((fret) => (fret === null ? 'x' : String(fret))).join('');
  };

  test('the open chord shapes of a beginner chart are found', () => {
    expect(shape('E')).toBe('022100');
    expect(shape('Em')).toBe('022000');
    expect(shape('A')).toBe('x02220');
    expect(shape('Am')).toBe('x02210');
    expect(shape('D')).toBe('xx0232');
    expect(shape('Dm')).toBe('xx0231');
    expect(shape('G')).toBe('320003');
    expect(shape('C')).toBe('x32010');
  });

  test('exactly those eight are known', () => {
    expect(knownChords().sort()).toEqual(['A', 'Am', 'C', 'D', 'Dm', 'E', 'Em', 'G']);
  });

  test('a chord can be named in words', () => {
    expect(shape('A minor')).toBe('x02210');
    expect(shape('e min')).toBe('022000');
    expect(shape('C major')).toBe('x32010');
    expect(shape('Cmaj')).toBe('x32010');
  });

  test('the notes of a chord are named', () => {
    const c = chordShape(GUITAR, 'C');
    if (!c.ok) {
      throw new Error(c.message);
    }
    expect(c.notes.map((note) => note.name)).toEqual(['C', 'E', 'G', 'C', 'E']);
    const am = chordShape(GUITAR, 'Am');
    if (!am.ok) {
      throw new Error(am.message);
    }
    expect(am.notes.map((note) => note.name)).toEqual(['A', 'E', 'A', 'C', 'E']);
  });

  test('a chord without an open shape, or a name that cannot be read, is answered with a message', () => {
    for (const name of ['F', 'Bm', 'F#m', 'Bb', 'Gm', 'Cm']) {
      expect(chordShape(GUITAR, name)).toMatchObject({ ok: false, message: expect.stringContaining('No open shape') });
    }
    expect(chordShape(GUITAR, 'F')).toMatchObject({
      message: 'No open shape for F yet. Riffbook knows: C, D, Dm, E, Em, G, A, Am.',
    });
    expect(chordShape(GUITAR, 'C7')).toMatchObject({
      ok: false,
      message: expect.stringContaining('not a chord Riffbook can read'),
    });
    expect(chordShape(GUITAR, 'banana')).toMatchObject({ ok: false });
  });

  test('other tunings and instruments are refused with a message, not given a guitar shape', () => {
    for (const tuning of [BASS, UKULELE, SEVEN_STRING, DROPPED_D]) {
      expect(chordShape(tuning, 'Am')).toMatchObject({
        ok: false,
        message: expect.stringContaining('six-string guitar in standard tuning'),
      });
    }
  });

  test('the two fingers that stay down between A minor and C are found', () => {
    const am = chordShape(GUITAR, 'Am');
    const c = chordShape(GUITAR, 'C');
    if (!am.ok || !c.ok) {
      throw new Error('A shape is missing');
    }
    const shared = sharedPlaces(am, c);
    expect(shared.map((note) => `${note.string}:${note.fret}`)).toEqual(['4:2', '2:1']);
  });
});

describe('names', () => {
  const read = (tuning: Tuning, name: string) => {
    const shape = namedShape(tuning, name);
    if (!shape.ok) {
      throw new Error(shape.message);
    }
    return shape;
  };

  test('a root alone, or with minor or major, is a chord', () => {
    expect(read(GUITAR, 'Am')).toMatchObject({ kind: 'chord', title: 'A minor chord', muted: [6] });
    expect(read(GUITAR, 'C major')).toMatchObject({ kind: 'chord', title: 'C major chord', muted: [6] });
    expect(read(GUITAR, ' d ')).toMatchObject({ kind: 'chord', title: 'D major chord', muted: [5, 6] });
    expect(layout(6, read(GUITAR, 'Em').notes)).toBe('0 2 2 0 0 0');
  });

  test('a longer name is a scale, from the open strings to fret 12 or within a position', () => {
    expect(read(GUITAR, 'A minor pentatonic at fret 5')).toMatchObject({
      kind: 'scale',
      title: 'A minor pentatonic scale, frets 5 to 8',
    });
    expect(layout(6, read(GUITAR, 'a  Minor Pentatonic fret 5').notes)).toBe('5,8 5,7 5,7 5,7 5,8 5,8');
    expect(read(GUITAR, 'A minor pentatonic')).toMatchObject({ kind: 'scale', title: 'A minor pentatonic scale' });
    expect(layout(6, read(GUITAR, 'E blues scale at fret 12').notes)).toBe(
      '12,15 12,13,14 12,14 12,14,15 12,15 12,15',
    );
  });

  test('"scale" after major or minor asks for the scale, not the chord', () => {
    expect(read(GUITAR, 'C major scale at fret 0')).toMatchObject({ kind: 'scale', title: 'C major scale, frets 0 to 3' });
    expect(layout(6, read(GUITAR, 'C major scale at fret 0').notes)).toBe('0,1,3 0,2,3 0,2,3 0,2 0,1,3 0,1,3');
    expect(read(GUITAR, 'A minor scale')).toMatchObject({ kind: 'scale', title: 'A natural minor scale' });
  });

  test('a scale is worked out for the instrument it is asked on', () => {
    expect(layout(4, read(BASS, 'A minor pentatonic at fret 5').notes)).toBe('5,8 5,7 5,7 5,7');
    expect(layout(7, read(SEVEN_STRING, 'A minor pentatonic at fret 5').notes)).toBe('5,8 5,8 5,7 5,7 5,7 5,8 5,8');
  });

  test('a word that every object has something under is an unknown scale like any other', () => {
    for (const kind of ['constructor', '__proto__']) {
      const message = `Unknown scale "${kind}". Riffbook knows: major, natural minor, major pentatonic, minor pentatonic, blues.`;
      expect(scaleShape(GUITAR, 'A', kind, null)).toEqual({ ok: false, message });
      expect(namedShape(GUITAR, `A ${kind}`)).toEqual({ ok: false, message });
    }
  });

  test('a name that is not known is answered with a message', () => {
    expect(namedShape(GUITAR, 'A bebop')).toMatchObject({
      ok: false,
      message: expect.stringContaining('Unknown scale "bebop"'),
    });
    expect(namedShape(GUITAR, 'F')).toMatchObject({ ok: false, message: expect.stringContaining('No open shape for F') });
    expect(namedShape(BASS, 'Am')).toMatchObject({
      ok: false,
      message: expect.stringContaining('six-string guitar in standard tuning'),
    });
    for (const name of ['C7', 'banana', 'H major', '']) {
      expect(namedShape(GUITAR, name)).toMatchObject({
        ok: false,
        message: expect.stringContaining('is not a name Riffbook can read'),
      });
    }
    expect(namedShape(GUITAR, 'A major at fret 40')).toMatchObject({
      ok: false,
      message: expect.stringContaining('Position 40'),
    });
  });

  test('a shape is put in words for a screen reader', () => {
    expect(shapeInWords(read(GUITAR, 'Am'), 6)).toBe(
      'A minor chord: string 6 not played; string 5 open; string 4 fret 2; string 3 fret 2; string 2 fret 1; string 1 open.',
    );
    expect(shapeInWords(read(BASS, 'A minor pentatonic at fret 5'), 4)).toBe(
      'A minor pentatonic scale, frets 5 to 8: string 4 frets 5, 8; string 3 frets 5, 7; string 2 frets 5, 7; string 1 frets 5, 7.',
    );
  });
});
