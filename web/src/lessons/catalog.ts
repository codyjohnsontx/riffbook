// The saved lessons. Each is a text file in public/lesson-files, fetched when
// it is opened: a sentence to say, then the statements that draw what the
// sentence is about (see lessonText.ts).
import { readLesson } from './lessonText.ts';
import type { LessonStep } from './lessonText.ts';

export type LessonEntry = {
  id: string;
  title: string;
  /** What kind of lesson it is, in a word or two. */
  kind: string;
  blurb: string;
  /** Where the lesson's text is served. */
  file: string;
};

export const LESSONS: LessonEntry[] = [
  {
    id: 'pentatonic-shape',
    title: 'The A minor pentatonic shape',
    kind: 'Scale',
    blurb: 'Five notes, two on each string, at the fifth fret.',
    file: '/lesson-files/pentatonic-shape.lesson.txt',
  },
  {
    id: 'am-to-c',
    title: 'Changing from A minor to C',
    kind: 'Chord change',
    blurb: 'Two fingers stay down. One moves.',
    file: '/lesson-files/am-to-c.lesson.txt',
  },
  {
    id: 'gravel-road',
    title: 'Gravel Road riff',
    kind: 'Riff',
    blurb: 'A four-bar riff in three levels, from its outline to the full part.',
    file: '/lesson-files/gravel-road.lesson.txt',
  },
];

export function findLesson(id: string) {
  return LESSONS.find((lesson) => lesson.id === id) ?? null;
}

/** The file of a lesson is missing, or what is served there is not a lesson. */
export class LessonFileError extends Error {
  constructor() {
    super('The lesson could not be read');
    this.name = 'LessonFileError';
  }
}

/** Fetches a lesson and reads it into its steps. */
export async function loadLesson(entry: LessonEntry, signal?: AbortSignal): Promise<LessonStep[]> {
  const response = await fetch(entry.file, { signal });
  const steps = response.ok ? readLesson(await response.text()) : null;
  if (!steps) {
    throw new LessonFileError();
  }
  return steps;
}
