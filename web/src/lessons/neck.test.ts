import { expect, test } from 'vitest';
import { STANDARD_GUITAR } from '../theory/pitch.ts';
import { lessonNeck } from './neck.ts';
import type { Part } from './parts.ts';

const part = (typeName: string, props: Record<string, unknown>): Part => ({ type: 'element', typeName, props });
const scale = (root: string, kind: string, position: number) => part('Scale', { root, kind, position });
const chord = (name: string) => part('Chord', { name });

/** The notes drawn, as string:fret, the note, and how it is drawn. */
function drawn(parts: Part[]) {
  return lessonNeck(STANDARD_GUITAR, parts).drawing.notes.map(
    (note) => `${note.string}:${note.fret} ${note.name}${note.isRoot ? ' root' : ''}${note.sign ? ` ${note.sign}` : ''}`,
  );
}
const ringed = (parts: Part[]) =>
  (lessonNeck(STANDARD_GUITAR, parts).drawing.rings ?? []).map((ring) => `${ring.string}:${ring.fret}`).sort();

test('a scale is named and the frets are worked out', () => {
  const neck = lessonNeck(STANDARD_GUITAR, [scale('A', 'minor pentatonic', 5)]);
  expect(drawn([scale('A', 'minor pentatonic', 5)]).sort()).toEqual(
    ['1:5 A root', '1:8 C', '2:5 E', '2:8 G', '3:5 C', '3:7 D', '4:5 G', '4:7 A root', '5:5 D', '5:7 E', '6:5 A root', '6:8 C'].sort(),
  );
  expect(neck.legend).toEqual([
    { sign: 'dot', text: 'A minor pentatonic' },
    { sign: 'root', text: 'The root, A' },
  ]);
  expect(neck.problems).toEqual([]);
  expect(neck.drawing.muted).toEqual([]);
  expect(neck.words).toBe(
    'A minor pentatonic scale, frets 5 to 8: string 6 frets 5, 8; string 5 frets 5, 7; string 4 frets 5, 7; string 3 frets 5, 7; string 2 frets 5, 8; string 1 frets 5, 8.',
  );
});

test('a marked note is ringed wherever the shape has it', () => {
  const parts = [scale('A', 'minor pentatonic', 5), part('Mark', { note: 'C', label: 'the minor third' })];
  expect(ringed(parts)).toEqual(['1:8', '3:5', '6:8']);
  const neck = lessonNeck(STANDARD_GUITAR, parts);
  expect(neck.legend.at(-1)).toEqual({ sign: 'ring', text: 'C: the minor third' });
  expect(neck.words).toContain('Ringed, C, the minor third: ');
});

test('a second chord is drawn with diamonds, and a place in both chords keeps its dot', () => {
  const notes = drawn([chord('Am'), chord('C')]);
  // A minor: x 0 2 2 1 0. C: x 3 2 0 1 0.
  expect(notes.sort()).toEqual(
    ['1:0 E both', '2:1 C both', '3:2 A', '4:2 E both', '5:0 A', '3:0 G diamond', '5:3 C diamond'].sort(),
  );
  const neck = lessonNeck(STANDARD_GUITAR, [chord('Am'), chord('C')]);
  expect(neck.legend).toEqual([
    { sign: 'dot', text: 'A minor chord' },
    { sign: 'diamond', text: 'C major chord' },
    { sign: 'muted', text: 'Not played' },
  ]);
  // Neither chord plays the lowest string.
  expect(neck.drawing.muted).toEqual([6]);
});

test('the fretted notes two chords share are ringed and counted', () => {
  const parts = [chord('Am'), chord('C'), part('Shared', { first: 'Am', second: 'C', label: 'stays down' })];
  expect(ringed(parts)).toEqual(['2:1', '4:2']);
  expect(lessonNeck(STANDARD_GUITAR, parts).legend).toContainEqual({
    sign: 'ring',
    text: 'stays down: 2 fretted notes shared by Am and C',
  });
});

test('a name Riffbook does not know gets a message, and the rest is still drawn', () => {
  const neck = lessonNeck(STANDARD_GUITAR, [
    scale('A', 'bebop', 5),
    chord('F'),
    chord('Em'),
    part('Mark', { note: 'H' }),
    part('Mark', { note: 'F#' }),
    part('Shared', { first: 'Em', second: 'C7' }),
  ]);
  expect(neck.problems).toHaveLength(5);
  expect(neck.problems[0]).toContain('"bebop"');
  expect(neck.problems[1]).toContain('F');
  expect(neck.problems[2]).toBe('"H" is not a note name, so nothing could be pointed at.');
  expect(neck.problems[3]).toBe('The note F# is not in what is drawn on the neck, so nothing could be pointed at.');
  expect(neck.problems[4]).toContain('C7');
  expect(neck.legend).toEqual([{ sign: 'dot', text: 'E minor chord' }]);
  expect(neck.drawing.notes).toHaveLength(6);
  expect(neck.drawing.rings).toEqual([]);
});

test('nothing named draws an empty neck', () => {
  expect(lessonNeck(STANDARD_GUITAR, [])).toEqual({
    drawing: { notes: [], muted: [], rings: [], flats: false },
    legend: [],
    problems: [],
    words: '',
  });
});
