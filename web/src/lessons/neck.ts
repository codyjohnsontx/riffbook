// Works out what the Fretboard of a lesson draws. A lesson names scales,
// chords and notes and never gives a fret: the frets come from ../theory.
// Nothing here uses React, OpenUI or alphaTab.
import type { NeckDrawing, NeckNote } from '../player/Fretboard.tsx';
import { chordShape, sharedPlaces } from '../theory/chords.ts';
import { parsePitchClass, pitchClassName, placedNote } from '../theory/pitch.ts';
import type { Place, Tuning } from '../theory/pitch.ts';
import { scaleShape } from '../theory/scales.ts';
import { numberOf, wordsOf } from './parts.ts';
import type { Part } from './parts.ts';

/** One line of the key under the neck: the sign and what it stands for. */
export type NeckLegend = {
  sign: 'dot' | 'root' | 'diamond' | 'ring' | 'muted';
  text: string;
};

export type LessonNeck = {
  drawing: NeckDrawing;
  legend: NeckLegend[];
  /** Why something the lesson named could not be drawn. */
  problems: string[];
  /** Everything drawn, in words, for a screen reader. */
  words: string;
};

const placeKey = (place: Place) => `${place.string}:${place.fret}`;

const where = (place: Place) => `string ${place.string} ${place.fret === 0 ? 'open' : `fret ${place.fret}`}`;

/** The strings and frets of a shape in words, from the lowest string: "string 6 frets 5, 8; string 5 frets 5, 7". */
function placesInWords(notes: Place[], strings: number) {
  const parts: string[] = [];
  for (let string = strings; string >= 1; string -= 1) {
    const frets = notes.filter((note) => note.string === string).map((note) => note.fret);
    if (frets.length === 1) {
      parts.push(where({ string, fret: frets[0] }));
    } else if (frets.length > 1) {
      parts.push(`string ${string} frets ${frets.join(', ')}`);
    }
  }
  return parts.join('; ');
}

/**
 * What the statements listed in a Fretboard draw on an instrument tuned as
 * `tuning`. The first scale or chord is drawn as round dots and the second as
 * diamonds, so that two shapes on one neck can be told apart. Mark and Shared
 * put rings round notes that are already drawn.
 */
export function lessonNeck(tuning: Tuning, parts: Part[]): LessonNeck {
  const notes = new Map<string, NeckNote>();
  const legend: NeckLegend[] = [];
  const problems: string[] = [];
  const words: string[] = [];
  /** A fret for each string of each chord drawn, lowest string first. Null is a string the chord does not play. */
  const chordFrets: (number | null)[][] = [];
  let flats = false;
  let shapes = 0;
  let scales = 0;

  // The first shape is drawn with dots. A shape after it is drawn with diamonds.
  function add(place: Place, name: string, isRoot: boolean, second: boolean) {
    const key = placeKey(place);
    const drawn = notes.get(key);
    if (!drawn) {
      notes.set(key, { ...place, name, isRoot, sign: second ? 'diamond' : undefined });
    } else if (second && drawn.sign === undefined) {
      drawn.sign = 'both';
    }
  }

  for (const part of parts) {
    if (part.typeName === 'Scale') {
      const position = numberOf(part, 'position');
      const scale = scaleShape(tuning, wordsOf(part, 'root'), wordsOf(part, 'kind'), position);
      if (!scale.ok) {
        problems.push(scale.message);
        continue;
      }
      const second = shapes > 0;
      shapes += 1;
      scales += 1;
      flats ||= scale.flats;
      for (const note of scale.notes) {
        add(note, note.name, note.isRoot, second);
      }
      const root = scale.notes.find((note) => note.isRoot)?.name;
      legend.push({ sign: second ? 'diamond' : 'dot', text: scale.title });
      if (root && !second) {
        legend.push({ sign: 'root', text: `The root, ${root}` });
      }
      words.push(
        `${scale.title} scale, frets ${scale.fromFret} to ${scale.toFret}: ${placesInWords(scale.notes, tuning.length)}.`,
      );
    } else if (part.typeName === 'Chord') {
      const chord = chordShape(tuning, wordsOf(part, 'name'));
      if (!chord.ok) {
        problems.push(chord.message);
        continue;
      }
      const second = shapes > 0;
      shapes += 1;
      chordFrets.push(chord.frets);
      const title = `${chord.name.replace(/m$/, '')} ${chord.quality} chord`;
      for (const note of chord.notes) {
        add(note, note.name, false, second);
      }
      legend.push({ sign: second ? 'diamond' : 'dot', text: title });
      words.push(`${title}: ${placesInWords(chord.notes, tuning.length)}.`);
    }
  }

  const rings = new Map<string, Place>();
  for (const part of parts) {
    if (part.typeName === 'Mark') {
      const asked = wordsOf(part, 'note');
      const pitchClass = parsePitchClass(asked);
      if (pitchClass === null) {
        problems.push(`"${asked}" is not a note name, so nothing could be pointed at.`);
        continue;
      }
      const name = pitchClassName(pitchClass, flats);
      const places = [...notes.values()].filter(
        (note) => placedNote(tuning, note.string, note.fret)?.pitchClass === pitchClass,
      );
      if (places.length === 0) {
        problems.push(`The note ${name} is not in what is drawn on the neck, so nothing could be pointed at.`);
        continue;
      }
      places.forEach((place) => rings.set(placeKey(place), { string: place.string, fret: place.fret }));
      const label = wordsOf(part, 'label');
      legend.push({ sign: 'ring', text: label ? `${name}: ${label}` : `The note ${name}` });
      words.push(`Ringed, ${label ? `${name}, ${label}` : `the note ${name}`}: ${places.map(where).join('; ')}.`);
    } else if (part.typeName === 'Shared') {
      const one = chordShape(tuning, wordsOf(part, 'first'));
      const other = chordShape(tuning, wordsOf(part, 'second'));
      if (!one.ok || !other.ok) {
        problems.push(!one.ok ? one.message : !other.ok ? other.message : '');
        continue;
      }
      const { held } = sharedPlaces(one, other);
      if (held.length === 0) {
        problems.push(`${one.name} and ${other.name} share no fretted note, so nothing could be ringed.`);
        continue;
      }
      held.forEach((place) => rings.set(placeKey(place), { string: place.string, fret: place.fret }));
      const label = wordsOf(part, 'label') || 'in both chords';
      const count = held.length === 1 ? '1 fretted note' : `${held.length} fretted notes`;
      legend.push({ sign: 'ring', text: `${label}: ${count} shared by ${one.name} and ${other.name}` });
      words.push(`Ringed, ${label}: ${held.map(where).join('; ')}.`);
    }
  }

  // A string is marked as not played only when chords are all that is drawn, and none of them plays it.
  const muted: number[] = [];
  if (chordFrets.length > 0 && scales === 0) {
    for (let string = 1; string <= tuning.length; string += 1) {
      if (chordFrets.every((frets) => frets[tuning.length - string] === null)) {
        muted.push(string);
      }
    }
    if (muted.length > 0) {
      legend.push({ sign: 'muted', text: 'Not played' });
      words.push(`Not played: ${muted.map((string) => `string ${string}`).join(', ')}.`);
    }
  }

  return {
    drawing: { notes: [...notes.values()], muted, rings: [...rings.values()], flats },
    legend,
    problems,
    words: words.join(' '),
  };
}
