import { expect, test } from 'vitest';
import { readLesson } from './lessonText.ts';

// The voice files as they are served. These checks hold for whatever voices are installed:
// a voice can be replaced, added or taken away without a change here.
const lists = import.meta.glob<string>('../../public/voices/**/*.json', { query: '?raw', import: 'default', eager: true });
const sounds = Object.keys(import.meta.glob('../../public/voices/**/*.mp3', { query: '?url' }));
const lessons = import.meta.glob<string>('../../public/lesson-files/*.lesson.txt', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const FOLDER = '../../public/voices/';
type Listed = { id?: unknown; name?: unknown; accent?: unknown; recordings?: unknown };
const manifest = lists[`${FOLDER}voices.json`];
const voices: Listed[] = manifest ? (JSON.parse(manifest) as { voices: Listed[] }).voices : [];
const said = new Set(
  Object.values(lessons).flatMap((text) => (readLesson(text) ?? []).map((step) => step.sentence)),
);

test('every voice in the list has a name and its own list of recordings', () => {
  expect(new Set(voices.map((voice) => voice.id)).size).toBe(voices.length);
  for (const voice of voices) {
    expect(typeof voice.id).toBe('string');
    expect(typeof voice.name).toBe('string');
    expect(lists[`${FOLDER}${String(voice.recordings)}`], String(voice.id)).toBeDefined();
  }
  // No list of recordings is left behind by a voice that was taken out of voices.json.
  expect(Object.keys(lists).sort()).toEqual(
    [...(manifest ? [`${FOLDER}voices.json`] : []), ...voices.map((voice) => `${FOLDER}${String(voice.recordings)}`)].sort(),
  );
});

test('every recording a voice lists is there, belongs to a sentence of a lesson, and no sound file is left over', () => {
  const listed: string[] = [];
  for (const voice of voices) {
    const path = `${FOLDER}${String(voice.recordings)}`;
    const folder = path.slice(0, path.lastIndexOf('/') + 1);
    const { sentences } = JSON.parse(lists[path]) as { sentences: Record<string, { file: string; seconds: number }> };
    for (const [sentence, recording] of Object.entries(sentences)) {
      expect(said, `${String(voice.id)}: ${sentence}`).toContain(sentence);
      expect(sounds, `${String(voice.id)}: ${sentence}`).toContain(`${folder}${recording.file}`);
      expect(recording.seconds, `${String(voice.id)}: ${sentence}`).toBeGreaterThan(0.5);
      listed.push(`${folder}${recording.file}`);
    }
  }
  expect([...sounds].sort()).toEqual(listed.sort());
});
