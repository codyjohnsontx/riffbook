// Works out an open-position shape for a named chord. The name is all that is
// given ("Am", "C"); the frets come from here.
//
// How a shape is found:
//   1. The name gives three notes: the root, the third and the fifth.
//   2. The root goes on the lowest of the three lowest strings that has it
//      within the first three frets.
//   3. Each higher string takes its lowest fret, from 0 to 3, that is one of
//      the three notes.
//   4. The shape is kept only if all three notes sound and it needs three
//      fingers or fewer.
// On a six-string guitar in standard tuning that finds the eight open chords
// a beginner's chart starts with and refuses the rest with a message, which
// is better than drawing a shape nobody can hold. Other tunings and other
// instruments are refused too: finding chords for them is separate work.
import { STANDARD_GUITAR, parsePitchClass, pitchClassName, placedNote, prefersFlats } from './pitch.ts';
import type { PlacedNote, Tuning } from './pitch.ts';

export type ChordNote = PlacedNote & {
  /** "R", "3", "b3" or "5". */
  interval: string;
  isRoot: boolean;
  name: string;
};

export type ChordShape = {
  ok: true;
  /** The name as Riffbook writes it: "Am", "C". */
  name: string;
  quality: 'major' | 'minor';
  /** A fret for each string, from the lowest string to the highest. Null is a string that is not played. */
  frets: (number | null)[];
  /** The notes that sound, from the lowest string to the highest. */
  notes: ChordNote[];
};

export type ChordResult = ChordShape | { ok: false; message: string };

const OPEN_SPAN = 3;
const MAX_FINGERS = 3;

type Named = { rootName: string; rootClass: number; quality: 'major' | 'minor' };

/** "Am", "A minor", "C" or "C major" as a root and a quality. Null for anything else. */
export function parseChordName(name: string): Named | null {
  const parts = /^([A-Ga-g][#b♯♭]?)\s*(m|min|minor|maj|major)?$/i.exec(name.trim());
  if (!parts) {
    return null;
  }
  const rootName = parts[1][0].toUpperCase() + parts[1].slice(1);
  const rootClass = parsePitchClass(rootName);
  if (rootClass === null) {
    return null;
  }
  // A capital M alone means major; a small m means minor.
  const word = parts[2] ?? '';
  const minor = word === 'm' || ['min', 'minor'].includes(word.toLowerCase());
  return { rootName, rootClass, quality: minor ? 'minor' : 'major' };
}

const label = (named: Named) => `${named.rootName}${named.quality === 'minor' ? 'm' : ''}`;

function isStandardGuitar(tuning: Tuning) {
  return tuning.length === STANDARD_GUITAR.length && STANDARD_GUITAR.every((open, i) => tuning[i] === open);
}

function buildShape(tuning: Tuning, named: Named): ChordShape | null {
  const { rootClass, quality } = named;
  const strings = tuning.length;
  const tones = new Map<number, string>([
    [rootClass, 'R'],
    [(rootClass + (quality === 'minor' ? 3 : 4)) % 12, quality === 'minor' ? 'b3' : '3'],
    [(rootClass + 7) % 12, '5'],
  ]);
  const flats = prefersFlats(named.rootName);

  // Step 2: the bass string and its fret.
  let bass: { string: number; fret: number } | null = null;
  for (const string of [strings, strings - 1, strings - 2]) {
    for (let fret = 0; fret <= OPEN_SPAN; fret += 1) {
      if (placedNote(tuning, string, fret)?.pitchClass === rootClass && (bass === null || fret < bass.fret)) {
        bass = { string, fret };
      }
    }
  }
  if (!bass) {
    return null;
  }

  // Step 3: the lowest of the three notes on each higher string.
  const frets: (number | null)[] = Array.from({ length: strings }, () => null);
  const notes: ChordNote[] = [];
  const add = (string: number, fret: number) => {
    const note = placedNote(tuning, string, fret)!;
    frets[strings - string] = fret;
    notes.push({
      ...note,
      interval: tones.get(note.pitchClass)!,
      isRoot: note.pitchClass === rootClass,
      name: pitchClassName(note.pitchClass, flats),
    });
  };
  add(bass.string, bass.fret);
  for (let string = bass.string - 1; string >= 1; string -= 1) {
    let found = false;
    for (let fret = 0; fret <= OPEN_SPAN && !found; fret += 1) {
      if (tones.has(placedNote(tuning, string, fret)!.pitchClass)) {
        add(string, fret);
        found = true;
      }
    }
    if (!found) {
      return null;
    }
  }

  // Step 4: complete, and possible to hold.
  if (new Set(notes.map((note) => note.pitchClass)).size < tones.size) {
    return null;
  }
  if (notes.filter((note) => note.fret > 0).length > MAX_FINGERS) {
    return null;
  }
  return { ok: true, name: label(named), quality, frets, notes };
}

/** Every chord that has an open shape, for the message that lists them. */
export function knownChords(): string[] {
  const known: string[] = [];
  for (const rootName of ['C', 'D', 'E', 'F', 'G', 'A', 'B']) {
    for (const quality of ['major', 'minor'] as const) {
      const shape = buildShape(STANDARD_GUITAR, { rootName, rootClass: parsePitchClass(rootName)!, quality });
      if (shape) {
        known.push(shape.name);
      }
    }
  }
  return known;
}

/** The open shape of a major or minor chord, or a message that says why there is none. */
export function chordShape(tuning: Tuning, name: string): ChordResult {
  const named = parseChordName(name);
  if (!named) {
    return {
      ok: false,
      message: `"${name.trim()}" is not a chord Riffbook can read. It reads major and minor chords such as C, Am or Em.`,
    };
  }
  if (!isStandardGuitar(tuning)) {
    return {
      ok: false,
      message: 'Chord shapes are worked out only for a six-string guitar in standard tuning. Scales work on this track.',
    };
  }
  const shape = buildShape(tuning, named);
  if (!shape) {
    return { ok: false, message: `No open shape for ${label(named)} yet. Riffbook knows: ${knownChords().join(', ')}.` };
  }
  return shape;
}

export type SharedPlaces = {
  /** Fretted places both chords use: the fingers that can stay down. */
  held: PlacedNote[];
  /** Strings both chords play open. */
  open: PlacedNote[];
};

/** The places two chord shapes have in common. */
export function sharedPlaces(one: ChordShape, other: ChordShape): SharedPlaces {
  const held: PlacedNote[] = [];
  const open: PlacedNote[] = [];
  for (const note of one.notes) {
    if (!other.notes.some((each) => each.string === note.string && each.fret === note.fret)) {
      continue;
    }
    const place = { string: note.string, fret: note.fret, midi: note.midi, pitchClass: note.pitchClass };
    (note.fret > 0 ? held : open).push(place);
  }
  return { held, open };
}
