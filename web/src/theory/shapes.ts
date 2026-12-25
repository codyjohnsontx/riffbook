// Reads a name a person types ("Am", "C major scale", "A minor pentatonic at
// fret 5") and gives the places it is played at, or a message when the name
// is not one Riffbook knows. Nothing here uses React or alphaTab.
import { chordShape, parseChordName } from './chords.ts';
import { prefersFlats } from './pitch.ts';
import type { Place, Tuning } from './pitch.ts';
import { scaleShape } from './scales.ts';

/** One place of a shape, and the note there without its octave. */
export type ShapeNote = Place & { name: string; isRoot: boolean };

export type NamedShape =
  | {
      ok: true;
      kind: 'chord' | 'scale';
      /** What is shown, in full: "A minor chord", "A minor pentatonic scale, frets 5 to 8". */
      title: string;
      notes: ShapeNote[];
      /** The strings a chord does not play, highest first. */
      muted: number[];
      /** Whether the notes of this key are spelled with flats. */
      flats: boolean;
    }
  | { ok: false; message: string };

// A root, then the kind of scale, then "scale" and "at fret 5" if they are there.
const SCALE_NAME = /^([A-Ga-g][#b♯♭]?)\s+(.+?)(?:\s+scale)?(?:\s+(?:at\s+)?fret\s+(\d{1,2}))?$/i;

/**
 * The shape a name stands for on an instrument tuned as `tuning`. A root with
 * nothing after it, or with "m", "minor" or "major", is a chord: "C", "Am",
 * "A minor". Anything longer is a scale: "A minor pentatonic", "C major
 * scale", "E blues at fret 12". Without a fret a scale is shown from the open
 * strings to fret 12.
 */
export function namedShape(tuning: Tuning, name: string): NamedShape {
  const typed = name.trim().replace(/\s+/g, ' ');

  if (parseChordName(typed)) {
    const chord = chordShape(tuning, typed);
    if (!chord.ok) {
      return chord;
    }
    return {
      ok: true,
      kind: 'chord',
      title: `${chord.name.replace(/m$/, '')} ${chord.quality} chord`,
      notes: chord.notes.map(({ string, fret, name: note, isRoot }) => ({ string, fret, name: note, isRoot })),
      muted: chord.frets.flatMap((fret, i) => (fret === null ? [chord.frets.length - i] : [])).reverse(),
      flats: prefersFlats(chord.name.replace(/m$/, '')),
    };
  }

  const parts = SCALE_NAME.exec(typed);
  if (!parts) {
    return {
      ok: false,
      message: `"${typed}" is not a name Riffbook can read. It reads chords such as C, Am or Em, and scales such as A minor pentatonic or C major scale at fret 7.`,
    };
  }
  // Said of a scale, "minor" alone is the natural minor.
  const kind = parts[2].toLowerCase() === 'minor' ? 'natural minor' : parts[2];
  const position = parts[3] === undefined ? null : Number(parts[3]);
  const scale = scaleShape(tuning, parts[1], kind, position);
  if (!scale.ok) {
    return scale;
  }
  return {
    ok: true,
    kind: 'scale',
    title: `${scale.title} scale${position === null ? '' : `, frets ${scale.fromFret} to ${scale.toFret}`}`,
    notes: scale.notes.map(({ string, fret, name: note, isRoot }) => ({ string, fret, name: note, isRoot })),
    muted: [],
    flats: scale.flats,
  };
}

/**
 * A shape in words, for a screen reader: each string from the lowest, with
 * the frets played on it. "String 6 not played, string 5 open, string 4 fret 2".
 */
export function shapeInWords(shape: Extract<NamedShape, { ok: true }>, strings: number) {
  const parts: string[] = [];
  for (let string = strings; string >= 1; string -= 1) {
    const frets = shape.notes.filter((note) => note.string === string).map((note) => note.fret);
    if (shape.muted.includes(string)) {
      parts.push(`string ${string} not played`);
    } else if (frets.length === 1) {
      parts.push(`string ${string} ${frets[0] === 0 ? 'open' : `fret ${frets[0]}`}`);
    } else if (frets.length > 1) {
      parts.push(`string ${string} frets ${frets.join(', ')}`);
    }
  }
  return `${shape.title}: ${parts.join('; ')}.`;
}
