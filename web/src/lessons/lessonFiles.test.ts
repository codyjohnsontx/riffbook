import { expect, test } from 'vitest';
import { LESSONS } from './catalog.ts';
import { findExercise, findLevel } from './exercises.ts';
import unknownNames from './fixtures/unknown-names.lesson.txt?raw';
import { readLesson } from './lessonText.ts';
import { library, PART_NAMES } from './library.tsx';
import { createParser } from './openui.ts';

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
  for (const lesson of LESSONS) {
    for (const step of readLesson(textOf(lesson.file))!) {
      for (const statement of step.statements) {
        const part = /=\s*([A-Z]\w*)\(/.exec(statement)![1];
        expect(PART_NAMES, statement).toContain(part);
        // A list holds names of other statements only: no list of numbers, which is what frets would be.
        for (const list of statement.match(/\[[^\]]*\]/g) ?? []) {
          expect(list, statement).toMatch(/^\[\s*([A-Za-z_]\w*(\s*,\s*[A-Za-z_]\w*)*)?\s*\]$/);
        }
        // Numbers are only the position of a scale and the bars of a tab.
        if (/(?<!\w)\d/.test(statement.replace(/"[^"]*"/g, ''))) {
          expect(['Scale', 'Bars', 'Listen'], statement).toContain(part);
        }
      }
    }
  }
});

test('every exercise, level and bar a saved lesson asks for exists', () => {
  for (const lesson of LESSONS) {
    for (const step of readLesson(textOf(lesson.file))!) {
      for (const statement of step.statements) {
        const score = /=\s*Score\("([^"]*)"(?:,\s*\[[^\]]*\](?:,\s*"([^"]*)")?)?\)/.exec(statement);
        if (score) {
          const found = findExercise(score[1]);
          expect(found.ok, statement).toBe(true);
          if (found.ok) {
            expect(findLevel(found.exercise, score[2]).ok, statement).toBe(true);
          }
        }
        const bars = /=\s*(?:Bars|Listen)\((\d+),\s*(\d+)/.exec(statement);
        if (bars) {
          const [from, to] = [Number(bars[1]), Number(bars[2])];
          expect(from >= 1 && from <= to && to <= 4, statement).toBe(true);
        }
      }
    }
  }
});

test('a lesson that names a part Riffbook does not have is still read', () => {
  const result = parsed(unknownNames);
  expect(result.root?.typeName).toBe('Lesson');
  expect(result.meta.errors.map((error) => error.code)).toContain('unknown-component');
});
