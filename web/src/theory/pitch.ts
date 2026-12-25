// Pitch arithmetic for a fretted instrument: which note is at a string and
// fret, and how notes are named. Nothing here uses React or alphaTab, so it is
// tested on its own. Strings are numbered as players count them: string 1 is
// the highest.

/** The open strings as MIDI note numbers, from string 1 (the highest) down. 60 is middle C. */
export type Tuning = readonly number[];

/** A six-string guitar in standard tuning: E4 B3 G3 D3 A2 E2. */
export const STANDARD_GUITAR: Tuning = [64, 59, 55, 50, 45, 40];

/** The highest fret a place can be at. */
export const LAST_FRET = 24;

/** One place on the neck. */
export type Place = {
  /** 1 is the highest string. */
  string: number;
  /** 0 is the open string. */
  fret: number;
};

/** A place and the note that sounds there. */
export type PlacedNote = Place & {
  midi: number;
  /** 0 to 11, where C is 0. */
  pitchClass: number;
};

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "A", "Bb" or "f#" as a pitch class, 0 to 11. Null when it is not a note name. */
export function parsePitchClass(name: string): number | null {
  const parts = /^([A-Ga-g])([#b♯♭]?)$/.exec(name.trim());
  if (!parts) {
    return null;
  }
  const sign = parts[2];
  const shift = sign === '#' || sign === '♯' ? 1 : sign === 'b' || sign === '♭' ? -1 : 0;
  return (LETTERS[parts[1].toUpperCase()] + shift + 12) % 12;
}

/** Whether a key with this root reads better with flats: "Bb", "Eb" and "F" do. */
export function prefersFlats(root: string) {
  const name = root.trim();
  return /[b♭]/.test(name.slice(1)) || name.toUpperCase() === 'F';
}

/** The name of a pitch class or a MIDI note without its octave: 9 and 57 are both "A". */
export function pitchClassName(pitch: number, flats = false) {
  return (flats ? FLAT_NAMES : SHARP_NAMES)[((pitch % 12) + 12) % 12];
}

/** A MIDI note with its octave: 45 is "A2" and 60 is "C4". */
export function midiName(midi: number, flats = false) {
  return `${pitchClassName(midi, flats)}${Math.floor(midi / 12) - 1}`;
}

/** The note at a string and fret, or null when the instrument has no such place. */
export function midiAt(tuning: Tuning, string: number, fret: number): number | null {
  if (!Number.isInteger(string) || string < 1 || string > tuning.length) {
    return null;
  }
  if (!Number.isInteger(fret) || fret < 0 || fret > LAST_FRET) {
    return null;
  }
  return tuning[string - 1] + fret;
}

export function placedNote(tuning: Tuning, string: number, fret: number): PlacedNote | null {
  const midi = midiAt(tuning, string, fret);
  return midi === null ? null : { string, fret, midi, pitchClass: ((midi % 12) + 12) % 12 };
}

/** Every place from one fret to another, both included, where a pitch class is found. The lowest string comes first. */
export function placesOf(tuning: Tuning, pitchClass: number, fromFret: number, toFret: number): PlacedNote[] {
  const places: PlacedNote[] = [];
  for (let string = tuning.length; string >= 1; string -= 1) {
    for (let fret = fromFret; fret <= toFret; fret += 1) {
      const note = placedNote(tuning, string, fret);
      if (note && note.pitchClass === pitchClass) {
        places.push(note);
      }
    }
  }
  return places;
}
