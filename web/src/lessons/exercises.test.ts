import * as alphaTab from '@coderline/alphatab';
import { expect, test } from 'vitest';
import { readScore } from '../player/engine.ts';
import { EXERCISES, findExercise, findLevel } from './exercises.ts';

alphaTab.Logger.logLevel = alphaTab.LogLevel.None;

const read = (tex: string) => readScore(new TextEncoder().encode(tex), 'alphatex');

/** Where each note of a tab starts and what it is: "bar:tick string/fret". */
function notesOf(tex: string) {
  const places: string[] = [];
  for (const bar of read(tex).tracks[0].staves[0].bars) {
    for (const beat of bar.voices[0].beats) {
      for (const note of beat.notes) {
        places.push(`${bar.index}:${beat.playbackStart} ${note.string}/${note.fret}`);
      }
    }
  }
  return places;
}

test('every level of every exercise is four bars of guitar that alphaTab reads', () => {
  for (const exercise of EXERCISES) {
    for (const level of exercise.levels) {
      const score = read(level.tex);
      expect(score.masterBars, `${exercise.id}, ${level.name}`).toHaveLength(4);
      expect(score.tracks).toHaveLength(1);
      expect(score.tracks[0].staves[0].tuning).toHaveLength(6);
      // No bar is left empty or half full.
      for (const bar of score.tracks[0].staves[0].bars) {
        const beats = bar.voices[0].beats;
        const length = beats.reduce((sum, beat) => sum + beat.playbackDuration, 0);
        expect(length, `${exercise.id}, ${level.name}, bar ${bar.index + 1}`).toBe(bar.masterBar.calculateDuration());
      }
    }
  }
});

test('the levels of an exercise keep one tempo, and each has every note of the level before', () => {
  for (const exercise of EXERCISES) {
    const tempos = exercise.levels.map((level) => read(level.tex).tempo);
    expect(new Set(tempos).size, exercise.id).toBe(1);
    exercise.levels.slice(1).forEach((level, i) => {
      const fuller = new Set(notesOf(level.tex));
      const missing = notesOf(exercise.levels[i].tex).filter((note) => !fuller.has(note));
      expect(missing, `${exercise.id}: ${exercise.levels[i].name} in ${level.name}`).toEqual([]);
      expect(fuller.size).toBeGreaterThan(notesOf(exercise.levels[i].tex).length);
    });
  }
});

test('the pentatonic climb goes up the shape for two bars, and comes back down to the root in the last two', () => {
  const found = findExercise('pentatonic-climb');
  if (!found.ok) {
    throw new Error(found.message);
  }
  const bars = read(found.exercise.levels[0].tex).tracks[0].staves[0].bars.map((bar) =>
    bar.voices[0].beats.flatMap((beat) => beat.notes.map((note) => note.realValue)),
  );
  // A minor pentatonic at the fifth fret as MIDI notes, from the A on the lowest string to the C on the highest.
  const shape = [45, 48, 50, 52, 55, 57, 60, 62, 64, 67, 69, 72];
  expect([...bars[0], ...bars[1]]).toEqual(shape);
  expect([...bars[2], ...bars[3]]).toEqual(shape.slice(0, -1).reverse());
});

test('an exercise is found by its name, and one that is not stored gets a message', () => {
  const found = findExercise(' gravel-road ');
  expect(found.ok && found.exercise.title).toBe('Gravel Road riff');
  expect(findExercise('campfire-song')).toEqual({
    ok: false,
    message: 'There is no exercise called "campfire-song". Riffbook has: pentatonic-climb, am-c-change, gravel-road.',
  });
});

test('a level is found by its name, and without a name it is the full part', () => {
  const found = findExercise('gravel-road');
  if (!found.ok) {
    throw new Error(found.message);
  }
  expect(findLevel(found.exercise, 'outline')).toEqual({ ok: true, index: 0 });
  expect(findLevel(found.exercise, undefined)).toEqual({ ok: true, index: 2 });
  expect(findLevel(found.exercise, ' ')).toEqual({ ok: true, index: 2 });
  expect(findLevel(found.exercise, 'Expert')).toEqual({
    ok: false,
    message: '"Gravel Road riff" has no level "Expert". Its levels are: Outline, Halfway, Full.',
  });
});
