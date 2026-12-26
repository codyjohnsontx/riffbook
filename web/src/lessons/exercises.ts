// The exercises that come with the lessons. A lesson asks for one by its
// name and never carries tab itself. Every one of them was written for
// Riffbook; none is taken from a song.
import amCChange from './exercises/am-c-change.alphatex?raw';
import gravelRoad1 from './exercises/gravel-road-1.alphatex?raw';
import gravelRoad2 from './exercises/gravel-road-2.alphatex?raw';
import gravelRoad3 from './exercises/gravel-road-3.alphatex?raw';
import pentatonicClimb from './exercises/pentatonic-climb.alphatex?raw';

export type ExerciseLevel = {
  name: string;
  /** The tab, as alphaTex. */
  tex: string;
};

export type Exercise = {
  id: string;
  title: string;
  /** From the easiest to the full part. An exercise without easier versions has one level. */
  levels: ExerciseLevel[];
};

export const EXERCISES: Exercise[] = [
  { id: 'pentatonic-climb', title: 'Pentatonic climb', levels: [{ name: 'Full', tex: pentatonicClimb }] },
  { id: 'am-c-change', title: 'A minor to C', levels: [{ name: 'Full', tex: amCChange }] },
  {
    id: 'gravel-road',
    title: 'Gravel Road riff',
    levels: [
      { name: 'Outline', tex: gravelRoad1 },
      { name: 'Halfway', tex: gravelRoad2 },
      { name: 'Full', tex: gravelRoad3 },
    ],
  },
];

export type Found<Value> = ({ ok: true } & Value) | { ok: false; message: string };

/** The exercise with this name, or a message that lists the ones there are. */
export function findExercise(id: string): Found<{ exercise: Exercise }> {
  const exercise = EXERCISES.find((each) => each.id === id.trim());
  if (exercise) {
    return { ok: true, exercise };
  }
  return {
    ok: false,
    message: `There is no exercise called "${id}". Riffbook has: ${EXERCISES.map((each) => each.id).join(', ')}.`,
  };
}

/** A level of an exercise by its name. Without a name it is the last one, the full part. */
export function findLevel(exercise: Exercise, level: string | null | undefined): Found<{ index: number }> {
  if (level === null || level === undefined || level.trim() === '') {
    return { ok: true, index: exercise.levels.length - 1 };
  }
  const index = exercise.levels.findIndex((each) => each.name.toLowerCase() === level.trim().toLowerCase());
  if (index >= 0) {
    return { ok: true, index };
  }
  return {
    ok: false,
    message: `"${exercise.title}" has no level "${level}". Its levels are: ${exercise.levels.map((each) => each.name).join(', ')}.`,
  };
}
