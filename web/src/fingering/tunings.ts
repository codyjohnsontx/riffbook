/** A note name with octave, where C4 is middle C (MIDI note 60). */
type NoteName = `${'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G'}${'' | '#' | 'b'}${number}`;

export interface Tuning {
  readonly id: string;
  readonly instrument: string;
  readonly name: string;
  /** Frets counted from the nut. Typical for the instrument; real ones vary. */
  readonly frets: number;
  /**
   * Open strings from the top line of the tab to the bottom line. This is the order of the lines
   * in a plain-text tab and of alphaTab's `staff.tuning`. It is not always high to low: on a
   * reentrant ukulele the bottom line is higher than the two lines above it.
   */
  readonly strings: readonly NoteName[];
}

export interface Position {
  /** 1 is the top line of the tab, as in MusicXML and alphaTex text. See `flipString` for alphaTab. */
  readonly string: number;
  /** The fret as written in the tab, counted from the capo. 0 is the open string. */
  readonly fret: number;
}

const guitar6 = { instrument: 'Guitar, 6 string', frets: 22 };
const guitar7 = { instrument: 'Guitar, 7 string', frets: 24 };
const bass4 = { instrument: 'Bass, 4 string', frets: 20 };
const bass5 = { instrument: 'Bass, 5 string', frets: 24 };
const sopranoUkulele = { instrument: 'Ukulele, soprano', frets: 12 };
const tenorUkulele = { instrument: 'Ukulele, tenor', frets: 18 };
const baritoneUkulele = { instrument: 'Ukulele, baritone', frets: 18 };

/** The only source of instruments, tunings and fret counts. */
export const tunings: readonly Tuning[] = [
  { id: 'guitar-6-standard', ...guitar6, name: 'Standard', strings: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'] },
  { id: 'guitar-6-half-step-down', ...guitar6, name: 'Half step down', strings: ['Eb4', 'Bb3', 'Gb3', 'Db3', 'Ab2', 'Eb2'] },
  { id: 'guitar-6-drop-d', ...guitar6, name: 'Drop D', strings: ['E4', 'B3', 'G3', 'D3', 'A2', 'D2'] },
  { id: 'guitar-6-dadgad', ...guitar6, name: 'DADGAD', strings: ['D4', 'A3', 'G3', 'D3', 'A2', 'D2'] },
  { id: 'guitar-6-open-g', ...guitar6, name: 'Open G', strings: ['D4', 'B3', 'G3', 'D3', 'G2', 'D2'] },
  { id: 'guitar-6-open-d', ...guitar6, name: 'Open D', strings: ['D4', 'A3', 'F#3', 'D3', 'A2', 'D2'] },
  { id: 'guitar-7-standard', ...guitar7, name: 'Standard', strings: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2', 'B1'] },
  { id: 'bass-4-standard', ...bass4, name: 'Standard', strings: ['G2', 'D2', 'A1', 'E1'] },
  { id: 'bass-5-standard', ...bass5, name: 'Standard', strings: ['G2', 'D2', 'A1', 'E1', 'B0'] },
  { id: 'ukulele-soprano-standard', ...sopranoUkulele, name: 'Standard (high G)', strings: ['A4', 'E4', 'C4', 'G4'] },
  { id: 'ukulele-tenor-standard', ...tenorUkulele, name: 'Standard (high G)', strings: ['A4', 'E4', 'C4', 'G4'] },
  { id: 'ukulele-baritone-standard', ...baritoneUkulele, name: 'Standard', strings: ['E4', 'B3', 'G3', 'D3'] },
];

const semitones: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11, '#': 1, b: -1 };

function midiNote(name: NoteName): number {
  const [, letter, accidental, octave] = /^([A-G])([#b]?)(-?\d+)$/.exec(name)!;
  return (Number(octave) + 1) * 12 + semitones[letter] + (semitones[accidental] ?? 0);
}

/** MIDI notes of the open strings without a capo, in the order of `tuning.strings`. */
export function openPitches(tuning: Tuning): number[] {
  return tuning.strings.map(midiNote);
}

/**
 * The MIDI note that sounds at a position: open string + capo + fret.
 * Undefined when the string does not exist, or the fret or capo is not a whole number from 0 up.
 * `tuning.frets` is only typical, so it does not limit the pitch.
 */
export function pitchAt(tuning: Tuning, { string, fret }: Position, capo = 0): number | undefined {
  const open = tuning.strings[string - 1];
  const validFrets = Number.isInteger(fret) && Number.isInteger(capo) && fret >= 0 && capo >= 0;
  if (open === undefined || !validFrets) {
    return undefined;
  }
  return midiNote(open) + capo + fret;
}

/**
 * Converts a string number between the two numberings, in either direction: 1 as the top line
 * (`Position`, a MusicXML note, alphaTex text) and 1 as the bottom line (alphaTab's
 * `note.string`, a MusicXML `staff-tuning` line).
 */
export function flipString(tuning: Tuning, string: number): number {
  return tuning.strings.length + 1 - string;
}
