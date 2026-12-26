import * as alphaTab from '@coderline/alphatab';
import { expect, test } from 'vitest';
import { readScore } from '../player/engine.ts';
import { STANDARD_GUITAR } from '../theory/pitch.ts';
import { LESSONS } from './catalog.ts';
import { findExercise, findLevel } from './exercises.ts';
import unknownNames from './fixtures/unknown-names.lesson.txt?raw';
import { programAt, readLesson } from './lessonText.ts';
import { library } from './library.tsx';
import { lessonNeck } from './neck.ts';
import { createParser } from './openui.ts';
import { barsInWords, numberOf, partsOf, wordsOf } from './parts.ts';
import type { Part } from './parts.ts';

alphaTab.Logger.logLevel = alphaTab.LogLevel.None;

// The saved lessons as they are served, by file name.
const files = import.meta.glob<string>('../../public/lesson-files/*.lesson.txt', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const textOf = (file: string) => files[`../../public${file}`];
const parser = createParser(library.toJSONSchema());

/** The statements of a lesson, read by OpenUI as the lesson page reads them. */
function parsed(text: string) {
  const steps = readLesson(text)!;
  return parser.parse(steps.flatMap((step) => step.statements).join('\n'));
}

/** What OpenUI reads once each sentence has brought its statements. A name written again later replaces the one before. */
function afterEachStep(text: string) {
  const steps = readLesson(text)!;
  return steps.map((step, at) => parser.parse(programAt(steps, at, step.statements.length)));
}

/** The parts in a value, with every part inside them. */
function partsIn(value: unknown): Part[] {
  return partsOf(value).flatMap((part) => [
    part,
    ...Object.values(part.props).flatMap((inner) => partsIn(inner)),
  ]);
}

/** What a lesson asks for that Riffbook does not have. */
function missingFrom(text: string) {
  const missing: string[] = [];
  for (const part of afterEachStep(text).flatMap(({ root }) => partsIn([root]))) {
    if (part.typeName === 'Fretboard') {
      missing.push(...lessonNeck(STANDARD_GUITAR, partsOf(part.props.shows)).problems);
    } else if (part.typeName === 'Score') {
      const found = findExercise(wordsOf(part, 'exercise'));
      if (!found.ok) {
        missing.push(found.message);
        continue;
      }
      const level = findLevel(found.exercise, wordsOf(part, 'level'));
      if (!level.ok) {
        missing.push(level.message);
        continue;
      }
      const { tex } = found.exercise.levels[level.index];
      const barCount = readScore(new TextEncoder().encode(tex), 'alphatex').masterBars.length;
      for (const range of partsOf(part.props.parts)) {
        const [from, to] = [numberOf(range, 'from'), numberOf(range, 'to')];
        const whole = Number.isInteger(from) && Number.isInteger(to);
        if (!whole || from < 1 || from > to || to > barCount) {
          missing.push(`${found.exercise.id} has no ${barsInWords(from, to)}`);
        }
      }
    }
  }
  return missing;
}

test('every saved lesson has its file, and every file is a saved lesson', () => {
  expect(Object.keys(files).sort()).toEqual(LESSONS.map((lesson) => `../../public${lesson.file}`).sort());
  expect(new Set(LESSONS.map((lesson) => lesson.id)).size).toBe(LESSONS.length);
});

test('every saved lesson is read by OpenUI without a complaint', () => {
  for (const lesson of LESSONS) {
    const steps = readLesson(textOf(lesson.file));
    expect(steps, lesson.id).not.toBeNull();
    expect(steps!.length, lesson.id).toBeGreaterThan(3);
    const result = parsed(textOf(lesson.file));
    expect(result.root?.typeName, lesson.id).toBe('Lesson');
    expect(result.meta.errors, lesson.id).toEqual([]);
    expect(result.meta.unresolved, lesson.id).toEqual([]);
    expect(result.meta.orphaned, lesson.id).toEqual([]);
    expect(result.meta.incomplete, lesson.id).toBe(false);
  }
});

test('a saved lesson names scales, chords and bars, and never gives a fret or a string', () => {
  // The only numbers are the position of a scale and the bars of a tab.
  const numbered = ['Scale.position', 'Bars.from', 'Bars.to', 'Listen.from', 'Listen.to'];
  for (const lesson of LESSONS) {
    for (const { root, meta } of afterEachStep(textOf(lesson.file))) {
      expect(meta.errors.filter((error) => error.code === 'unknown-component'), lesson.id).toEqual([]);
      for (const part of partsIn([root])) {
        for (const [name, value] of Object.entries(part.props)) {
          const values: unknown[] = Array.isArray(value) ? value : [value];
          if (values.some((each) => typeof each === 'number')) {
            expect(numbered, lesson.id).toContain(`${part.typeName}.${name}`);
          }
        }
      }
    }
  }
});

test('everything a saved lesson asks for exists', () => {
  for (const lesson of LESSONS) {
    const text = textOf(lesson.file);
    const used = afterEachStep(text).flatMap(({ root }) => partsIn([root]).map((part) => part.typeName));
    expect(used, lesson.id).toEqual(expect.arrayContaining(['Fretboard', 'Score', 'Bars', 'Listen']));
    expect(missingFrom(text), lesson.id).toEqual([]);
  }
});

test('what does not exist is found however the statement is written, also when a later one replaces it', () => {
  const missing = missingFrom(`
One.
root = Lesson([ board, score ])
board = Fretboard( [Chord( "H" )] )
score = Score( "gone", [Listen(1, 2)])
Two.
score = Score("gravel-road", [], "Expert")
Three.
score = Score("am-c-change", [ Bars( 4, 5 ) ])
`);
  expect(missing).toEqual(
    expect.arrayContaining([
      expect.stringContaining('"H" is not a chord'),
      expect.stringContaining('no exercise called "gone"'),
      expect.stringContaining('no level "Expert"'),
      'am-c-change has no bars 4 to 5',
    ]),
  );
});

test('a lesson that names a part Riffbook does not have is still read', () => {
  const result = parsed(unknownNames);
  expect(result.root?.typeName).toBe('Lesson');
  expect(result.meta.errors.map((error) => error.code)).toContain('unknown-component');
});
