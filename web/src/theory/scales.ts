// Works out where a named scale sits on the neck. The name is all that is
// given ("A", "minor pentatonic", fret 5); the frets come from here. It works
// for any tuning and any number of strings.
import { LAST_FRET, parsePitchClass, pitchClassName, placedNote, prefersFlats } from './pitch.ts';
import type { PlacedNote, Tuning } from './pitch.ts';

/** The scales Riffbook knows, as semitones above the root. */
export const SCALES: Record<string, readonly number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  'natural minor': [0, 2, 3, 5, 7, 8, 10],
  'major pentatonic': [0, 2, 4, 7, 9],
  'minor pentatonic': [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
};

const DEGREES = ['R', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7'];

/** How many frets one hand position covers: the first finger's fret and the three above it. */
const POSITION_SPAN = 4;

/** The highest fret a hand position can start at. */
const LAST_POSITION = 12;

/** Without a position a scale is shown from the open strings to here, one octave up the neck. */
const WHOLE_NECK_TO = 12;

export type ScaleNote = PlacedNote & {
  /** "R" for the root, otherwise the step above it: "b3", "4", "5". */
  degree: string;
  isRoot: boolean;
  /** The note without its octave, spelled for the key: "A", "C", "Bb". */
  name: string;
};

export type ScaleResult =
  | {
      ok: true;
      /** The name as Riffbook writes it: "A minor pentatonic". */
      title: string;
      root: string;
      kind: string;
      /** The lowest and highest fret the notes were looked for at. */
      fromFret: number;
      toFret: number;
      /** Whether the notes of this key are spelled with flats. */
      flats: boolean;
      /** From the lowest string to the highest, and from the lowest fret up on each. */
      notes: ScaleNote[];
    }
  | { ok: false; message: string };

/**
 * The notes of a scale on the neck. `position` is the fret under the first
 * finger, and the notes are those within that hand position; 0 is the open
 * position, from the open strings to fret 3. With null the notes are all of
 * them from the open strings to fret 12.
 */
export function scaleShape(tuning: Tuning, root: string, kind: string, position: number | null): ScaleResult {
  const rootClass = parsePitchClass(root);
  if (rootClass === null) {
    return { ok: false, message: `"${root}" is not a note name. Use a letter from A to G, with # or b if needed.` };
  }
  const key = kind.trim().toLowerCase().replace(/\s+/g, ' ');
  const steps = SCALES[key];
  if (!steps) {
    return { ok: false, message: `Unknown scale "${kind.trim()}". Riffbook knows: ${Object.keys(SCALES).join(', ')}.` };
  }
  if (position !== null && (!Number.isInteger(position) || position < 0 || position > LAST_POSITION)) {
    return { ok: false, message: `Position ${position} is not a fret from 0 to ${LAST_POSITION}.` };
  }

  const letter = root.trim().toUpperCase();
  const flats = prefersFlats(root) || (key.includes('minor') && ['D', 'G', 'C', 'F'].includes(letter));
  const fromFret = position ?? 0;
  const toFret = Math.min(LAST_FRET, position === null ? WHOLE_NECK_TO : position + POSITION_SPAN - 1);
  const notes: ScaleNote[] = [];
  for (let string = tuning.length; string >= 1; string -= 1) {
    for (let fret = fromFret; fret <= toFret; fret += 1) {
      const note = placedNote(tuning, string, fret)!;
      const step = (note.pitchClass - rootClass + 12) % 12;
      if (steps.includes(step)) {
        notes.push({ ...note, degree: DEGREES[step], isRoot: step === 0, name: pitchClassName(note.pitchClass, flats) });
      }
    }
  }
  const rootName = pitchClassName(rootClass, flats);
  return { ok: true, title: `${rootName} ${key}`, root: rootName, kind: key, fromFret, toFret, flats, notes };
}
