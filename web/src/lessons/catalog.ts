// The saved lessons. Each is a text file in public/lessons, fetched when it
// is opened: a sentence to say, then the statements that draw what the
// sentence is about (see lessonText.ts).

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
    file: '/lessons/pentatonic-shape.lesson.txt',
  },
  {
    id: 'am-to-c',
    title: 'Changing from A minor to C',
    kind: 'Chord change',
    blurb: 'Two fingers stay down. One moves.',
    file: '/lessons/am-to-c.lesson.txt',
  },
  {
    id: 'gravel-road',
    title: 'Gravel Road riff',
    kind: 'Riff',
    blurb: 'A four-bar riff in three levels, from its outline to the full part.',
    file: '/lessons/gravel-road.lesson.txt',
  },
];

export function findLesson(id: string) {
  return LESSONS.find((lesson) => lesson.id === id) ?? null;
}
