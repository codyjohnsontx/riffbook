import { expect, test } from 'vitest';
import { programAt, readLesson, revealTimes } from './lessonText.ts';

const text = `
First sentence.
root = Lesson([board])
board = Fretboard([shape], "A shape")

Second sentence.
shape = Scale("A", "minor pentatonic", 5)
Third sentence, with nothing to draw.
`;

test('a lesson is read as sentences, each with the statements under it', () => {
  expect(readLesson(text)).toEqual([
    { sentence: 'First sentence.', statements: ['root = Lesson([board])', 'board = Fretboard([shape], "A shape")'] },
    { sentence: 'Second sentence.', statements: ['shape = Scale("A", "minor pentatonic", 5)'] },
    { sentence: 'Third sentence, with nothing to draw.', statements: [] },
  ]);
});

test('statements written before the first sentence belong to it', () => {
  expect(readLesson('root = Lesson([tip])\r\nOnly sentence.\r\ntip = Tip("Go slowly.")')).toEqual([
    { sentence: 'Only sentence.', statements: ['root = Lesson([tip])', 'tip = Tip("Go slowly.")'] },
  ]);
});

test('text that is not a lesson is not read as one', () => {
  expect(readLesson('')).toBeNull();
  expect(readLesson('root = Lesson([])')).toBeNull();
  // What a server that answers every address with the app's page sends for a missing file.
  expect(readLesson('<!doctype html>\n<html lang="en">\n<body>Riffbook</body>\n</html>')).toBeNull();
});

test('what is drawn grows by the statements that have appeared', () => {
  const steps = readLesson(text)!;
  expect(programAt(steps, 0, 0)).toBe('');
  expect(programAt(steps, 0, 1)).toBe('root = Lesson([board])');
  expect(programAt(steps, 1, 0)).toBe('root = Lesson([board])\nboard = Fretboard([shape], "A shape")');
  expect(programAt(steps, 1, 1).split('\n')).toHaveLength(3);
  expect(programAt(steps, 2, 5).split('\n')).toHaveLength(3);
});

test('the statements of a sentence are spread over it, and the page comes with its first part', () => {
  expect(revealTimes([])).toEqual([]);
  expect(revealTimes(['a = Tip("x")'])).toEqual([0]);
  expect(revealTimes(['a = Chord("C")', 'b = Chord("G")'])).toEqual([0, 0.5]);
  expect(revealTimes(['root = Lesson([a])', 'a = Chord("C")', 'b = Chord("G")'])).toEqual([0, 0, 0.5]);
  expect(revealTimes(['root = Lesson([])'])).toEqual([0]);
});
