// @vitest-environment node
import { importer, model } from '@coderline/alphatab';
import { describe, expect, test } from 'vitest';
import { maxTextTabLength, readTextTab, type TextTabResult } from './textTab.ts';

// Every tab in this file was written for these tests.

type ReadTab = Extract<TextTabResult, { status: 'ok' }>;

function read(text: string): ReadTab {
  const result = readTextTab(text);
  if (result.status !== 'ok') throw new Error(`Expected a tab, got ${JSON.stringify(result)}`);
  return result;
}

/** Joins the lines of one or more systems. */
const tab = (...lines: string[]) => lines.join('\n');

/** The issues other than the notice that every tab with unnamed strings gets. */
const besidesNames = (issues: ReadTab['issues']) => issues.filter(({ message }) => !message.includes('without names'));

/** Loads alphaTex with alphaTab itself. Strings are numbered from the top line. */
function load({ alphaTex }: ReadTab) {
  const score = importer.ScoreLoader.loadAlphaTex(alphaTex);
  const staff = score.tracks[0].staves[0];
  const strings = staff.tuning.length;
  const beats = staff.bars.map((bar) => bar.voices[0].beats);
  return {
    score,
    tuning: staff.tuning,
    notes: beats.flat().flatMap((beat) => beat.notes),
    /** One text per bar: beats split by spaces, notes in a chord by +, written string:fret. */
    bars: beats.map((bar) =>
      bar
        .map((beat) =>
          beat.isRest
            ? 'r'
            : beat.notes
                .map((note) => `${strings - note.string + 1}:${note.isDead ? 'x' : note.fret}`)
                .sort()
                .join('+'),
        )
        .join(' '),
    ),
    durations: beats.map((bar) => bar.map((beat) => `${beat.duration}${'.'.repeat(beat.dots)}`).join(' ')),
    timeSignatures: score.masterBars.map((bar) => `${bar.timeSignatureNumerator}/${bar.timeSignatureDenominator}`),
  };
}

const plain = tab(
  'e|---------------|-0-------------|',
  'B|-------------1-|---3-----------|',
  'G|---------0-2---|-----2---------|',
  'D|-----0-2-------|-------0-------|',
  'A|-0-3-----------|---------------|',
  'E|---------------|---------------|',
);

describe('strings, frets and bars', () => {
  test('reads labelled strings', () => {
    const result = read(plain);
    const loaded = load(result);

    expect(loaded.bars).toEqual(['5:0 5:3 4:0 4:2 3:0 3:2 2:1', '1:0 2:3 3:2 4:0']);
    expect(loaded.tuning).toEqual([64, 59, 55, 50, 45, 40]);
    expect(result).toMatchObject({ barCount: 2, noteCount: 11, issues: [] });
  });

  test('reads the same notes without labels', () => {
    const unlabelled = plain.replace(/^./gm, '');
    expect(load(read(unlabelled)).bars).toEqual(load(read(plain)).bars);
    expect(load(read(unlabelled.replaceAll('|', '-'))).bars).toHaveLength(1);
  });

  test('reads two-digit frets and chords, also when a 9 sits under the 0 of a 10', () => {
    const result = read(
      tab(
        'e|-10-12-0-|-10--|',
        'B|-10----1-|--9--|',
        'G|-11----0-|--9--|',
        'D|-------2-|-----|',
        'A|-------3-|-----|',
        'E|---------|-12--|',
      ),
    );
    expect(load(result).bars).toEqual(['1:10+2:10+3:11 1:12 1:0+2:1+3:0+4:2+5:3', '1:10+2:9+3:9+6:12']);
    expect(result.issues).toEqual([]);
  });

  test('reads several systems with text between them', () => {
    const result = read(tab('My tune', '', plain, '', '  Second part', plain, 'the end'));

    expect(load(result).bars).toHaveLength(4);
    expect(result.noteCount).toBe(22);
    expect(result.issues.map(({ kind, line, column, text }) => ({ kind, line, column, text }))).toEqual([
      { kind: 'text', line: 1, column: 1, text: 'My tune' },
      { kind: 'text', line: 10, column: 3, text: 'Second part' },
      { kind: 'text', line: 17, column: 1, text: 'the end' },
    ]);
  });

  test('keeps empty bars and does not add bars for double bar lines', () => {
    const line = (top: string) => tab(top, ...Array<string>(5).fill('|----||----|----||'));
    expect(load(read(line('|-3--||----|-5--||'))).bars).toEqual(['1:3', 'r', '1:5']);
  });

  test('reads lines of different lengths', () => {
    const result = read(
      tab(
        'e|-0---|-1---|-3---|',
        'B|-----|',
        'G|-----|-0---|',
        'D|-----|-----|-----',
        'A|-----|-----|-----|',
        'E|-3---|-----|-----|',
      ),
    );
    expect(load(result).bars).toEqual(['1:0+6:3', '1:1+3:0', '1:3']);
    expect(result.issues).toEqual([]);
  });

  test('matches bars in order when one string is a character longer', () => {
    const rest = ['|-----|-----|', '|-----|-----|', '|-----|-----|'];
    expect(load(read(tab('|-10----|-5---|', '|-7---|-6---|', '|-----|-----|', ...rest))).bars).toEqual([
      '1:10+2:7',
      '1:5+2:6',
    ]);
  });

  test('keeps a two-digit fret whole when it crosses the bar line of the other strings', () => {
    const result = read(
      tab('|----|----|', '|----|----|', '|----|----|', '|----|----|', '|----|----|', '|---12---5'),
    );
    expect(load(result).bars.join(' ')).toContain('6:12');
    expect(result.noteCount).toBe(2);
  });

  test('reads a string line without a single dash', () => {
    const empty = '|------|';
    expect(load(read(tab('|5h7p5|', empty, empty, empty))).bars).toEqual(['1:5 1:7 1:5']);
  });

  test('reports a bar line that only one string has', () => {
    const empty = '|---------|';
    const result = read(tab('|-1--|-2--|', empty, empty, empty, empty, empty));
    expect(load(result).bars).toEqual(['1:1 1:2']);
    expect(besidesNames(result.issues)).toMatchObject([{ kind: 'bar', line: 1, column: 6 }]);
  });

  test('reads tab characters and every kind of line ending', () => {
    for (const ending of ['\r\n', '\r', '\n']) {
      expect(load(read(plain.replaceAll('\n', ending))).bars).toEqual(load(read(plain)).bars);
    }
    const tabbed = read(tab('e\t|-3-?-|', 'B\t|--\t-|', 'G\t|-----|', 'D\t|-----|', 'A\t|-----|', 'E\t|-3---|'));
    expect(load(tabbed).bars[0]).toMatch(/^1:3\+6:3/);
    // The column is the one in the text as it was given.
    expect(tabbed.issues).toMatchObject([{ kind: 'symbol', line: 1, column: 7, text: '?' }]);
  });

  test('leaves a divider and a chord row above a system out of the strings', () => {
    for (const row of ['-------------------', 'D------A-----------']) {
      const result = read(tab(row, plain));
      expect(load(result).bars).toEqual(load(read(plain)).bars);
      expect(result.issues).toMatchObject([{ kind: 'block', line: 1 }]);
    }
  });

  test('splits systems that touch', () => {
    expect(load(read(tab(plain, plain))).bars).toHaveLength(4);
    expect(load(read(tab(plain, plain).replace(/^./gm, ''))).bars).toHaveLength(4);
    const bass = tab('G|-2-|', 'D|---|', 'A|---|', 'E|---|');
    expect(load(read(tab(bass, bass))).bars).toEqual(['1:2', '1:2']);
  });

  const bass = tab('|-2-|', '|---|', '|---|', '|---|');
  const six = tab('--0--2--3--', ...Array<string>(5).fill('-----------'));
  const triplet = tab(' |-3-|', ...Array<string>(6).fill('|--0--2--|'));

  test.each([
    ['a plain tab', six, 6, ['1:0 1:2 1:3']],
    ['a divider above it', tab('-----------', six), 7, ['2:0 2:2 2:3']],
    ['a divider above a bass system', tab('-----', bass.replaceAll('|', '-')), 5, ['2:2']],
    ['two touching bass systems', tab(bass, bass), 8, ['1:2+5:2']],
    ['three touching bass systems', tab(bass, bass, bass), 6, ['1:2+5:2', '3:2']],
    ['names on the first of two touching systems', tab('G|-2-|', 'D|---|', 'A|---|', 'E|---|', bass), 8, ['1:2+5:2']],
    ['two systems', tab(bass, '', bass), 4, ['1:2', '1:2']],
  ])('says once that unnamed strings were guessed: %s', (_, text, strings, bars) => {
    const result = read(text);
    expect(load(result).bars).toEqual(bars);
    expect(result.issues).toMatchObject([{ kind: 'tuning', line: text.startsWith('G') ? 5 : 1, column: 1 }]);
    expect(result.issues[0].message).toContain(`number of strings (${strings}) and the tuning were guessed`);
  });

  test('says that unnamed strings were read with the names of the first system', () => {
    const named = tab('d|-2-|', 'A|---|', 'F|---|', 'C|---|', 'G|---|', 'C|---|');
    const result = read(tab(named, '', named.replace(/^./gm, '')));
    expect(result.tuning.join(' ')).toBe('D4 A3 F3 C3 G2 C2');
    expect(load(result).bars).toEqual(['1:2', '1:2']);
    expect(result.issues).toMatchObject([{ kind: 'tuning', line: 8, column: 1 }]);
    expect(result.issues[0].message).toContain('read with the names given elsewhere');
    expect(result.issues[0].message).not.toContain('guessed');
  });

  test('says that unnamed strings were guessed when a rhythm mark is read as a string', () => {
    const result = read(triplet);
    expect(result.tuning).toHaveLength(7);
    expect(result.issues).toMatchObject([{ kind: 'tuning', line: 1, column: 2, text: '|-3-|' }]);
    expect(result.issues[0].message).toContain('(7)');
  });

  test('does not call named strings a guess', () => {
    const eight = ['e', 'B', 'G', 'D', 'A', 'E', 'B', 'F#'];
    expect(read(tab(...eight.map((label) => `${label}|-2-|`))).issues).toEqual([]);
    expect(read(tab(...eight.map((_, i) => `${i + 1}|-2-|`))).issues).toEqual([]);
  });

  test('leaves string numbers out of the notes', () => {
    const numbered = (strings: number) => tab(...Array.from({ length: strings }, (_, i) => `${i + 1}|-0-1-|`));
    const chords = (strings: number) =>
      [0, 1].map((fret) => Array.from({ length: strings }, (_, i) => `${i + 1}:${fret}`).join('+')).join(' ');

    const result = read(numbered(6));
    expect(load(result).bars).toEqual([chords(6)]);
    expect(result.issues).toEqual([]);
    expect(load(read(tab('-------------', numbered(6)))).bars).toEqual([chords(6)]);
    expect(load(read(tab(numbered(4), numbered(4)))).bars).toEqual([chords(4), chords(4)]);
    expect(read(numbered(6).replace('1|-0-1-|', '1|-0-?-|')).issues).toMatchObject([
      { kind: 'symbol', line: 1, column: 6, text: '?' },
    ]);
  });

  test.each([' |', ':|', '.|', ')|'])('leaves string numbers out of the notes when written as "1%s"', (end) => {
    const result = read(tab(...[1, 2, 3, 4, 5, 6].map((number) => `${number}${end}-0-1-|`)));
    expect(load(result).bars).toEqual(['1:0+2:0+3:0+4:0+5:0+6:0 1:1+2:1+3:1+4:1+5:1+6:1']);
    expect(result.issues).toEqual([]);
  });

  test('reports strings numbered from the bottom line up and reads them top line first', () => {
    const system = tab('6|-3-1-|', ...[5, 4, 3, 2, 1].map((number) => `${number}|-----|`));
    const result = read(tab(system, '', system));
    expect(load(result).bars).toEqual(['1:3 1:1', '1:3 1:1']);
    expect(result.issues).toMatchObject([{ kind: 'tuning', line: 1, column: 1, text: '6' }]);
  });

  test('keeps a first fret before a bar line when the lines are not numbered', () => {
    const result = read(tab('3|-0-1-|', ...Array<string>(5).fill('-|-----|')));
    expect(load(result).bars).toEqual(['1:3', '1:0 1:1']);
  });

  test.each([
    ['left', ['D----3---5---', 'A----3---5---', 'F#---3---5---', 'D----3---5---', 'A----3---5---', 'D----3---5---']],
    ['right', [' D---3---5---', ' A---3---5---', 'F#---3---5---', ' D---3---5---', ' A---3---5---', ' D---3---5---']],
    ['body', ['D---3---5---|', 'A---3---5---|', 'F#---3---5---|', 'D---3---5---|', 'A---3---5---|', 'D---3---5---|']],
    ['body without bar lines', ['D---3---5---', 'A---3---5---', 'F#---3---5---', 'D---3---5---', 'A---3---5---', 'D---3---5---']],
    ['tab', ['D\t---3---5---', 'A\t---3---5---', 'F#\t---3---5---', 'D\t---3---5---', 'A\t---3---5---', 'D\t---3---5---']],
  ])('lines up chords under labels of different widths: %s', (_, lines) => {
    const result = read(tab(...lines));
    const chord = (fret: number) => [1, 2, 3, 4, 5, 6].map((string) => `${string}:${fret}`).join('+');
    expect(load(result).bars).toEqual([`${chord(3)} ${chord(5)}`]);
    expect(result.issues).toEqual([]);
  });

  test('reports strings that line up neither by body nor by source column', () => {
    const result = read(tab('D---3---', 'A---3-----', 'F#---3----', 'D---3-', 'A---3--', 'D---3---------'));
    expect(result.noteCount).toBe(6);
    expect(result.issues).toMatchObject([{ kind: 'block', line: 1 }]);
  });

  test('gives the source column when labels have different widths', () => {
    const lines = ['D----3---5---', 'A--------?---', 'F#-------?---', 'D------------', 'A------------', 'D------------'];
    expect(read(tab(...lines)).issues).toMatchObject([
      { line: 2, column: 10, text: '?' },
      { line: 3, column: 10, text: '?' },
    ]);
  });
});

describe('guitar and bass in one tab', () => {
  /** A block with the given bars on its top line and nothing on the others. */
  const block = (names: string, ...bars: string[]) =>
    tab(...names.split(' ').map((name, i) => `${name}|${bars.map((bar) => `${i ? bar.replace(/./g, '-') : bar}|`).join('')}`));
  const guitar = (...bars: string[]) => block('e B G D A E', ...bars);
  const bass = (...bars: string[]) => block('G D A E', ...bars);
  const unnamed = (text: string) => text.replace(/^[^|]+/gm, '');

  /** The bars of each track by its name, as alphaTab reads them. Also checks what must hold for any tab. */
  function loadTracks(result: ReadTab): Record<string, string[]> {
    const { score } = load(result);
    expect(score.tracks.map(({ name }) => name)).toEqual(result.tracks.map(({ name }) => name));
    let notes = 0;
    const bars = score.tracks.map((track, i) => {
      const [staff] = track.staves;
      expect(staff.tuning).toEqual(result.tracks[i].tuning.map(openString));
      expect(track.playbackInfo.program).toBe(result.tracks[i].instrument);
      expect(staff.bars).toHaveLength(result.barCount);
      return staff.bars.map((bar) => {
        const { beats } = bar.voices[0];
        notes += beats.flatMap((beat) => beat.notes).length;
        if (!beats.every((beat) => beat.isRest)) {
          expect(bar.calculateDuration()).toBe(bar.masterBar.calculateDuration(false));
        }
        return beats
          .map((beat) => {
            const frets = beat.notes.map((note) => `${staff.tuning.length - note.string + 1}:${note.fret}`);
            return `${frets.sort().join('+') || 'r'}/${beat.duration}${'.'.repeat(beat.dots)}`;
          })
          .join(' ');
      });
    });
    expect(notes).toBe(result.noteCount);
    return Object.fromEntries(result.tracks.map(({ name }, i) => [name, bars[i]]));
  }

  test('reads blocks that take turns', () => {
    const result = read(
      tab(
        guitar('-0-1-2-3-', '-5---7---'),
        '',
        bass('-3---5---', '-7-------'),
        '',
        guitar('-8---8---'),
        '',
        bass('-2-------'),
      ),
    );
    expect(loadTracks(result)).toEqual({
      Guitar: ['1:0/4 1:1/4 1:2/4 1:3/4', '1:5/2 1:7/2', '1:8/2 1:8/2'],
      Bass: ['1:3/2 1:5/2', '1:7/1', '1:2/1'],
    });
    expect(result.tracks).toEqual([
      { name: 'Guitar', instrument: 25, tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'] },
      { name: 'Bass', instrument: 33, tuning: ['G2', 'D2', 'A1', 'E1'] },
    ]);
    expect(result).toMatchObject({ barCount: 3, noteCount: 12, issues: [] });
    expect(result.tuning).toEqual(result.tracks[0].tuning);
  });

  test('keeps the order of the text when the bass comes first', () => {
    const result = read(tab(bass('-3---'), '', guitar('-1---'), '', bass('-4---'), '', guitar('-2---')));
    expect(loadTracks(result)).toEqual({ Bass: ['1:3/1', '1:4/1'], Guitar: ['1:1/1', '1:2/1'] });
    expect(result.issues).toEqual([]);
  });

  test.each([
    ['in blocks of the same size', [bass('-5---', '-6---'), bass('-7---', '-8---')]],
    ['in one block', [bass('-5---', '-6---', '-7---', '-8---')]],
  ])('reads all guitar and then all bass, %s', (_, basses) => {
    const guitars = [guitar('-1---', '-2---'), guitar('-3---', '-4---')];
    const result = read(tab(...[...guitars, ...basses].flatMap((text) => [text, ''])));
    expect(loadTracks(result)).toEqual({
      Guitar: ['1:1/1', '1:2/1', '1:3/1', '1:4/1'],
      Bass: ['1:5/1', '1:6/1', '1:7/1', '1:8/1'],
    });
    expect(result.issues).toEqual([]);
  });

  test('lines up a bass block in the middle with the guitar block above it and says so', () => {
    const result = read(tab(guitar('-1---'), '', guitar('-2---'), '', bass('-5---'), '', guitar('-3---')));
    expect(loadTracks(result)).toEqual({ Guitar: ['1:1/1', '1:2/1', '1:3/1'], Bass: ['r/1', '1:5/1', 'r/1'] });
    expect(result.issues).toMatchObject([{ kind: 'bar', line: 1, column: 1 }]);
    expect(result.issues[0].message).toContain('The Bass track rests here');
  });

  test('starts both tracks at the first bar when it is unclear which bars belong together', () => {
    const result = read(tab(guitar('-1---', '-2---'), '', guitar('-3---', '-4---'), '', bass('-5---', '-6---', '-7---')));
    expect(loadTracks(result)).toEqual({
      Guitar: ['1:1/1', '1:2/1', '1:3/1', '1:4/1'],
      Bass: ['1:5/1', '1:6/1', '1:7/1', 'r/1'],
    });
    expect(result.issues).toMatchObject([{ kind: 'bar', line: 15, column: 1 }]);
    expect(result.issues[0].message).toContain('unclear which bars');
  });

  test('keeps later blocks together after a pair with different bar counts', () => {
    const result = read(tab(guitar('-1---', '-2---'), '', bass('-5---'), '', guitar('-3---'), '', bass('-6---')));
    expect(loadTracks(result)).toEqual({ Guitar: ['1:1/1', '1:2/1', '1:3/1'], Bass: ['1:5/1', 'r/1', '1:6/1'] });
    expect(result.issues).toMatchObject([{ kind: 'bar', line: 8 }]);
  });

  test('gives each track its own tuning', () => {
    const result = read(tab(block('d A F C G C', '-1---'), '', block('F C G D', '-2---')));
    expect(result.tracks.map(({ tuning }) => tuning.join(' '))).toEqual(['D4 A3 F3 C3 G2 C2', 'F2 C2 G1 D1']);
    expect(loadTracks(result)).toEqual({ Guitar: ['1:1/1'], Bass: ['1:2/1'] });
    expect(result.issues).toEqual([]);
  });

  test.each([
    ['half a step lower', 'eb Bb Gb Db Ab Eb'],
    ['open', 'D A G D A D'],
  ])('reads a guitar block that is tuned %s later as the next bars of one track', (_, names) => {
    const result = read(tab(guitar('-1---'), '', block(names, '-2---')));
    expect(result.tracks.map(({ name }) => name)).toEqual(['Guitar']);
    expect(load(result).bars).toEqual(['1:1', '1:2']);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(result.issues.every(({ kind, message }) => kind === 'tuning' && message.includes('differently earlier'))).toBe(true);
  });

  test.each([
    ['the top four guitar strings', 'e B G D'],
    ['a ukulele', 'A E C G'],
    ['a banjo', 'D B G D G'],
    ['a second guitar with 7 strings', 'e B G D A E B'],
  ])('reports a block for %s, with and without a bass', (_, names) => {
    const other = block(names, '-3---');
    const lines = other.split('\n').map((_, i) => ['block', 8 + i]);

    const alone = read(tab(guitar('-1---'), '', other));
    expect(alone.tracks.map(({ name }) => name)).toEqual(['Guitar']);
    expect(load(alone).bars).toEqual(['1:1']);
    expect(alone.issues.map(({ kind, line }) => [kind, line])).toEqual(lines);

    const withBass = read(tab(guitar('-1---'), '', other, '', bass('-2---')));
    expect(loadTracks(withBass)).toEqual({ Guitar: ['1:1/1'], Bass: ['1:2/1'] });
    expect(withBass.issues.map(({ kind, line }) => [kind, line])).toEqual(lines);
  });

  test('reads a tab for one other instrument', () => {
    const result = read(tab(block('A E C G', '-1---'), '', block('A E C G', '-2---')));
    expect(result.tracks.map(({ name }) => name)).toEqual(['Ukulele']);
    expect(load(result).bars).toEqual(['1:1', '1:2']);
    expect(result.issues).toEqual([]);
  });

  test('reads one unnamed guitar block next to several 5-string bass blocks', () => {
    const low = (bar: string) => block('G D A E B', bar);
    const result = read(tab(unnamed(guitar('-1---')), '', low('-2---'), '', low('-3---')));
    expect(loadTracks(result)).toEqual({ Guitar: ['1:1/1', 'r/1'], Bass: ['1:2/1', '1:3/1'] });
    expect(result.issues.map(({ kind }) => kind)).not.toContain('block');
  });

  test('keeps one track when a single string is tuned differently later', () => {
    const result = read(tab(guitar('-1---'), '', block('e B G D A D', '-2---'), '', bass('-3---')));
    expect(result.tracks).toHaveLength(2);
    expect(result.issues.map(({ kind }) => kind)).toContain('tuning');
  });

  test.each([
    ['neither', unnamed(guitar('-1---')), unnamed(bass('-2---')), [1, 8]],
    ['only the guitar', guitar('-1---'), unnamed(bass('-2---')), [8]],
    ['only the bass', unnamed(guitar('-1---')), bass('-2---'), [1]],
  ])('reads blocks when %s has names', (_, first, second, lines) => {
    const result = read(tab(first, '', second));
    expect(loadTracks(result)).toEqual({ Guitar: ['1:1/1'], Bass: ['1:2/1'] });
    expect(result.issues.map(({ kind, line }) => [kind, line])).toEqual(lines.map((line) => ['tuning', line]));
  });

  test.each([
    ['guitar first', [guitar('-1---'), bass('-2---'), guitar('-3---'), bass('-4---')]],
    ['bass first', [bass('-2---'), guitar('-1---'), bass('-4---'), guitar('-3---')]],
  ])('splits named blocks that touch, %s', (_, blocks) => {
    const result = read(tab(...blocks));
    expect(loadTracks(result)).toEqual({ Guitar: ['1:1/1', '1:3/1'], Bass: ['1:2/1', '1:4/1'] });
    expect(result.issues).toEqual([]);
  });

  test.each([
    ['guitar first', 'G D A E B', ['Guitar', 'Bass', 'Guitar', 'Bass']],
    ['bass first', 'G D A E B', ['Bass', 'Guitar', 'Bass', 'Guitar']],
    ['bass first with a dropped string', 'G D A E A', ['Bass', 'Guitar']],
    ['one of each', 'G D A E B', ['Guitar', 'Bass']],
  ])('splits named blocks that touch when the bass has 5 strings, %s', (_, names, order) => {
    const blocks = order.map((name, i) => (name === 'Bass' ? block(names, `-${i}---`) : guitar(`-${i}---`)));
    const result = read(tab(...blocks));
    const barsOf = (name: string) => order.flatMap((other, i) => (other === name ? [`1:${i}/1`] : []));
    expect(loadTracks(result)).toEqual({ Guitar: barsOf('Guitar'), Bass: barsOf('Bass') });
    expect(result.tracks.find(({ name }) => name === 'Bass')?.tuning).toHaveLength(5);
    expect(result.issues).toEqual([]);
  });

  test('reports a stray block with too few strings', () => {
    const result = read(tab(guitar('-1---'), '', bass('-2---'), '', block('G D A', '-3---')));
    expect(loadTracks(result)).toEqual({ Guitar: ['1:1/1'], Bass: ['1:2/1'] });
    expect(result.issues.map(({ kind, line }) => [kind, line])).toEqual([13, 14, 15].map((line) => ['block', line]));
  });

  test.each([
    ['a string missing', block('e B G D A', '-3---')],
    ['a string missing and no names', unnamed(block('e B G D A', '-3---'))],
    ['a rhythm row above it', tab('|-3-|', unnamed(guitar('-3---')))],
  ])('reports a guitar block with %s', (_, stray) => {
    const result = read(tab(guitar('-1---'), '', guitar('-2---'), '', stray));
    expect(result.tracks).toHaveLength(1);
    expect(result.barCount).toBe(2);
    expect(result.issues).toMatchObject(stray.split('\n').map((_, i) => ({ kind: 'block', line: 15 + i })));
  });

  test('reports a kind of block without notes', () => {
    const result = read(tab(guitar('-1---'), '', bass('-----')));
    expect(result.tracks).toHaveLength(1);
    expect(result.issues.map(({ kind, line }) => [kind, line])).toEqual([8, 9, 10, 11].map((line) => ['block', line]));
  });

  test('gives notes at the same column the same time, also when one track has fewer', () => {
    const result = read(tab(guitar('-0-1-2-3-4-5-'), '', bass('---3-------5-')));
    expect(loadTracks(result)).toEqual({
      Guitar: ['1:0/8 1:1/8 1:2/8 1:3/8 1:4/8 1:5/8'],
      Bass: ['r/8 1:3/2 1:5/8'],
    });
  });

  test('fills up the shorter track when bars are not equally wide', () => {
    const result = read(tab(guitar('-0-1-2-3-'), '', bass('-3-5-7-')));
    expect(loadTracks(result)).toEqual({ Guitar: ['1:0/4 1:1/4 1:2/4 1:3/4'], Bass: ['1:3/4 1:5/4 1:7/4 r/4'] });
    expect(result.issues).toMatchObject([{ kind: 'bar', line: 8, column: 3 }]);
    expect(result.issues[0].message).toContain('may not line up');
  });

  test('says which bar may not line up when one dash is missing', () => {
    const top = ['-0-1-2-3-4-5-', '-0-1-2-3-4-5-'];
    const even = read(tab(guitar(...top), '', bass('-3-----5-----', '-3-----5-----')));
    expect(even.issues).toEqual([]);
    const uneven = read(tab(guitar(...top), '', bass('-3-----5-----', '-3-----5----')));
    loadTracks(uneven);
    expect(uneven.issues).toMatchObject([{ kind: 'bar', line: 8, column: 17 }]);
  });

  test.each([
    ['a short', '-0-1-2-3-', 1],
    ['a split', `${'-1-2-3-4'.repeat(10)}-`, 3],
  ])('does not say that %s bar may not line up when the other track only rests', (_, bar, bars) => {
    const result = read(tab(guitar(bar, '-1---'), '', bass('---', '-2---')));
    expect(loadTracks(result).Bass).toEqual([...Array<string>(bars).fill('r/1'), '1:2/1']);
    expect(result.issues.filter(({ line }) => line >= 8)).toEqual([]);
    expect(result.issues).toHaveLength(bars > 1 ? 1 : 0);
  });

  test('splits a very long bar for both tracks in the same place', () => {
    const result = read(tab(guitar(`${'-1-2-3-4'.repeat(10)}-`), '', bass(`-5${'-'.repeat(62)}-7${'-'.repeat(15)}`)));
    const { Guitar, Bass } = loadTracks(result);
    expect(Guitar.map((bar) => bar.split(' ').length)).toEqual([16, 16, 8]);
    expect(Bass.map((bar) => bar.replace(/\/.*/, ''))).toEqual(['1:5', 'r', '1:7']);
    expect(result.issues).toMatchObject([{ kind: 'bar', line: 1 }]);
  });

  test('says so when a split bar is not equally wide in both tracks', () => {
    const long = `${'-1-2-3-4'.repeat(10)}-`;
    const result = read(tab(guitar(long), '', bass(`-5${'-'.repeat(37)}-7${'-'.repeat(38)}`)));
    loadTracks(result);
    expect(result.issues).toMatchObject([
      { kind: 'bar', line: 1, column: 3 },
      { kind: 'bar', line: 8, column: 3 },
    ]);
    expect(result.issues[1].message).toContain('may not line up');
  });

  test('keeps techniques inside their own track', () => {
    const result = read(tab(guitar('-5h7---'), '', bass('-----3-')));
    const [first, second] = load(result).score.tracks.map(({ staves }) =>
      staves[0].bars.flatMap((bar) => bar.voices[0].beats.flatMap((beat) => beat.notes)),
    );
    expect(first[0].hammerPullDestination).toBe(first[1]);
    expect(second.map((note) => note.isHammerPullOrigin)).toEqual([false]);
  });

  test('loads and fills every bar for random tabs', () => {
    const random = seededRandom(41);
    const row = (width: number) =>
      Array.from({ length: width }, () => (random() < 0.2 ? String(Math.floor(random() * 10)) : '-')).join('');
    for (let n = 0; n < 200; n++) {
      const blocks = Array.from({ length: 2 + Math.floor(random() * 5) }, () => {
        const widths = Array.from({ length: 1 + Math.floor(random() * 3) }, () => 8 + Math.floor(random() * 3) * 10);
        const names = random() < 0.5 ? 'eBGDAE' : 'GDAE';
        return tab(...[...names].map((name) => `${name}|${widths.map((width) => `-${row(width)}|`).join('')}`), '');
      });
      loadTracks(read(tab(guitar('-1---'), '', bass('-1---'), '', ...blocks)));
    }
  });
});

describe('tunings', () => {
  const system = (labels: string) =>
    tab(...labels.split(' ').map((label, i) => `${label.padEnd(3)}|-${i}-|`));

  test.each([
    ['G D A E', 'G2 D2 A1 E1'],
    ['A E C G', 'A4 E4 C4 G4'],
    ['E B G D', 'E4 B3 G3 D3'],
    ['G D A E B', 'G2 D2 A1 E1 B0'],
    ['e B G D A D', 'E4 B3 G3 D3 A2 D2'],
    ['d A F# D A D', 'D4 A3 F#3 D3 A2 D2'],
    ['Eb Bb Gb Db Ab Eb', 'Eb4 Bb3 Gb3 Db3 Ab2 Eb2'],
    ['E4 B3 G3 D3 A2 C2', 'E4 B3 G3 D3 A2 C2'],
    ['Cb Cb G D A B#', 'Cb4 Cb4 G3 D3 A2 B#1'],
    ['A E C G D A', 'A3 E3 C3 G2 D2 A1'],
    ['e B G D A A', 'E4 B3 G3 D3 A2 A1'],
    ['e B G D A E B', 'E4 B3 G3 D3 A2 E2 B1'],
    ['e B G D A E B F#', 'E4 B3 G3 D3 A2 E2 B1 F#1'],
  ])('%s', (labels, tuning) => {
    const result = read(system(labels));
    const loaded = load(result);
    expect(result.tuning.join(' ')).toBe(tuning);
    expect(loaded.tuning).toEqual(tuning.split(' ').map((name) => openString(name)));
    expect(loaded.bars).toEqual([result.tuning.map((_, i) => `${i + 1}:${i}`).join('+')]);
  });

  // Published pitches, with the lowest pitch or the short fifth string on the bottom line.
  test.each([
    ['D C G C G', 'D4 C4 G3 C3 G4'],
    ['D C G D G', 'D4 C4 G3 D3 G4'],
    ['B F# D A', 'B4 F#4 D4 A4'],
    ['G E A D G C', 'G4 E4 A3 D3 G2 C2'],
  ])('guesses %s and says so', (labels, tuning) => {
    const result = read(system(labels));
    expect(result.tuning.join(' ')).toBe(tuning);
    expect(result.issues).toMatchObject([{ kind: 'tuning', line: 1, column: 1, text: labels }]);
  });

  test.each([
    ['F C G D', 'F2 C2 G1 D1'],
    ['G D A D', 'G2 D2 A1 D1'],
    ['F C G C', 'F2 C2 G1 C1'],
    ['Gb Db Ab Eb Bb', 'Gb2 Db2 Ab1 Eb1 Bb0'],
    ['G D A E A', 'G2 D2 A1 E1 A0'],
    ['d A F C G C', 'D4 A3 F3 C3 G2 C2'],
    ['A E C G D G', 'A3 E3 C3 G2 D2 G1'],
    ['e B G D A E A', 'E4 B3 G3 D3 A2 E2 A1'],
    ['eb Bb Gb Db Ab Eb Bb F', 'Eb4 Bb3 Gb3 Db3 Ab2 Eb2 Bb1 F1'],
  ])('reads the lowered standard tuning %s without an issue', (labels, tuning) => {
    const result = read(system(labels));
    expect(result.tuning.join(' ')).toBe(tuning);
    expect(result.issues).toEqual([]);
  });

  test.each([4, 5, 6, 7, 8])('%i strings without labels', (strings) => {
    const result = read(tab(...Array<string>(strings).fill('|-2-|')));
    expect(load(result).tuning).toHaveLength(strings);
    expect(result.noteCount).toBe(strings);
  });

  test('reports a tab with the lowest string on top and reads it top line first', () => {
    const result = read(system('E A D G B e'));
    expect(load(result).bars).toEqual(['1:0+2:1+3:2+4:3+5:4+6:5']);
    expect(result.issues).toMatchObject([{ kind: 'tuning', line: 1, column: 1, text: 'E A D G B E' }]);
  });

  test('reports labels that change later in the tab', () => {
    const result = read(tab(system('e B G D A E'), '', system('e B G D A D')));
    expect(result.issues).toMatchObject([{ kind: 'tuning', line: 13, column: 1, text: 'D' }]);
  });
});

describe('lengths', () => {
  const line = (top: string) => tab(top, ...Array<string>(5).fill(`|${'-'.repeat(top.length - 2)}|`));

  test.each([
    ['|-0-1-2-3-4-5-6-7-|', '8 8 8 8 8 8 8 8', '4/4'],
    ['|--0--1--2--3--|', '4 4 4 4', '4/4'],
    ['|-0-1-2-|', '4 4 4', '3/4'],
    ['|-5-------|', '1', '4/4'],
    ['|-9-10-12-9-|', '4 4 4 4', '4/4'],
    ['|-9---10--12--9---|', '4 4 4 4', '4/4'],
    ['|-0---1-2-3---4-5-|', '4 8 8 4 8 8', '4/4'],
    ['|-0-----1-2---3---|', '4. 8 4 4', '4/4'],
    ['|---------0-1-2-3-|', '2 8 8 8 8', '4/4'],
    ['|-0-1-2-3-4-|', '4 4 4 4 4', '5/4'],
  ])('%s', (top, durations, timeSignature) => {
    const loaded = load(read(line(top)));
    expect(loaded.durations).toEqual([durations]);
    expect(loaded.timeSignatures).toEqual([timeSignature]);
  });

  test('fills every bar exactly', () => {
    const random = seededRandom(7);
    for (let n = 0; n < 200; n++) {
      const cells = Array.from({ length: 40 }, () => (random() < 0.3 ? String(Math.floor(random() * 10)) : '-'));
      const { score } = load(read(line(`|-1${cells.join('')}|`)));
      for (const bar of score.tracks[0].staves[0].bars) {
        expect(bar.calculateDuration()).toBe(bar.masterBar.calculateDuration(false));
      }
    }
  });

  test('splits a very long bar and says so', () => {
    const result = read(line(`|${'-1-2-3-4'.repeat(10)}-|`));
    expect(load(result).bars.map((bar) => bar.split(' ').length)).toEqual([16, 16, 8]);
    expect(besidesNames(result.issues)).toMatchObject([{ kind: 'bar', line: 1 }]);
  });
});

describe('technique marks', () => {
  const read1 = (top: string) => {
    const result = read(tab(`e|${top}|`, ...['B', 'G', 'D', 'A', 'E'].map((label) => `${label}|${top.replace(/[^|]/g, '-')}|`)));
    return { ...result, ...load(result) };
  };
  const marks = (issues: ReadTab['issues']) => issues.map(({ kind, column, text }) => [kind, column, text]);

  test('hammer-ons and pull-offs', () => {
    const { bars, notes, issues } = read1('-5h7p5---5-|-h-7--');
    expect(bars).toEqual(['1:5 1:7 1:5 1:5', '1:7']);
    expect(notes.map((note) => note.isHammerPullOrigin)).toEqual([true, true, false, true, false]);
    expect(notes[0].hammerPullDestination).toBe(notes[1]);
    expect(issues).toEqual([]);
  });

  test('slides between notes, into a note and out of a note', () => {
    const { SlideInType, SlideOutType } = model;
    const { notes, issues } = read1('-5/7\\5--/9--\\4---|-3/--|-3\\--|');
    expect(notes.map(({ fret, slideInType, slideOutType }) => [fret, slideInType, slideOutType])).toEqual([
      [5, SlideInType.None, SlideOutType.Legato],
      [7, SlideInType.None, SlideOutType.Legato],
      [5, SlideInType.None, SlideOutType.None],
      [9, SlideInType.IntoFromBelow, SlideOutType.None],
      [4, SlideInType.IntoFromAbove, SlideOutType.None],
      [3, SlideInType.None, SlideOutType.OutUp],
      [3, SlideInType.None, SlideOutType.OutDown],
    ]);
    expect(issues).toEqual([]);
  });

  test('bends and releases', () => {
    const { bars, notes, issues } = read1('-7b9--7b--7b(8)--7b9r7--7br--7b9--r7--');
    expect(bars).toEqual(['1:7 1:7 1:7 1:7 1:7 1:7']);
    // Quarter tones: a whole step is 4. alphaTab adds a hold point to a bend with a release.
    expect(notes.map((note) => note.bendPoints?.map(({ value }) => value))).toEqual([
      [0, 4],
      [0, 4],
      [0, 2],
      [0, 4, 4, 0],
      [0, 4, 4, 0],
      [0, 4, 4, 0],
    ]);
    expect(issues).toEqual([]);
  });

  test.each([
    ['|---|---|', '|-7b9--', [0, 4]],
    ['|-----|---|', '|-7b9r7--', [0, 4, 4, 0]],
  ])('reads a bend target on the bar line of the other strings once: %s %s', (others, line, points) => {
    const result = read(tab(...Array<string>(5).fill(others), line));
    const { bars, notes } = load(result);
    expect(bars).toEqual(['6:7', 'r']);
    expect(notes[0].bendPoints?.map(({ value }) => value)).toEqual(points);
    expect(besidesNames(result.issues)).toEqual([]);
  });

  test('keeps the number after a bend that cannot be right', () => {
    const { bars, issues } = read1('-7b5---');
    expect(bars).toEqual(['1:7 1:5']);
    expect(marks(issues)).toEqual([['mark', 5, 'b5']]);
  });

  test('vibrato and dead notes', () => {
    const { bars, notes, issues } = read1('-7~~~--x-X-5--~~-');
    expect(bars).toEqual(['1:7 1:x 1:x 1:5']);
    expect(notes.map((note) => note.vibrato !== model.VibratoType.None)).toEqual([true, false, false, true]);
    expect(issues).toEqual([]);
  });

  test('reports every mark that has nothing to belong to', () => {
    const { bars, issues } = read1('-h-r-b-~-/-5h-');
    expect(bars).toEqual(['r r 1:5']);
    expect(marks(issues)).toEqual([
      ['mark', 4, 'h'],
      ['mark', 6, 'r'],
      ['mark', 8, 'b'],
      ['mark', 10, '~'],
      ['mark', 12, '/'],
      ['mark', 15, 'h'],
    ]);
  });

  test('reports a hammer-on whose target is too many bars away', () => {
    const { notes, issues } = read1('-5h-|----|----|----|-7--');
    expect(notes[0].isHammerPullOrigin).toBe(false);
    expect(marks(issues)).toEqual([['mark', 5, 'h']]);
  });

  test('reports unclear frets and unknown signs without losing the notes beside them', () => {
    const { bars, issues } = read1('-(5)--<12>--57--123--05--t7*-');
    expect(bars).toEqual(['1:5 1:12 1:7']);
    expect(marks(issues)).toEqual([
      ['symbol', 4, '('],
      ['symbol', 6, ')'],
      ['symbol', 9, '<'],
      ['symbol', 12, '>'],
      ['fret', 15, '57'],
      ['fret', 19, '123'],
      ['fret', 24, '05'],
      ['symbol', 28, 't'],
      ['symbol', 30, '*'],
    ]);
  });

  test('reports text after a string line', () => {
    const result = read(plain.replace('|\nB', '|  x2 let ring\nB'));
    expect(result.noteCount).toBe(11);
    expect(result.issues).toMatchObject([{ kind: 'text', line: 1, column: 37, text: 'x2 let ring' }]);
  });
});

describe('text after a string line', () => {
  const system = (first: string, others: string) => tab(first, ...['B', 'G', 'D', 'A', 'E'].map((label) => label + others));

  test.each([
    'repeat 2-3 times',
    'x4 - slower',
    '(palm-mute)',
    '- slower',
    '-- 2-3 times',
    '--> 2-3 times',
    '2-3x',
    'P.M. 2-3-4',
    'x2 |',
    'x2|',
    '2x |',
    'x2 - |',
    'repeat 2--3 times',
    '2-3 x-x',
    'x2 | 2-3 times, and then 4-5 times more slowly',
  ])(
    'after a closing bar line: %s',
    (comment) => {
      const result = read(system(`e|-0-1-2-3-|  ${comment}`, '|---------|'));
      expect(load(result).bars).toEqual(['1:0 1:1 1:2 1:3']);
      expect(load(result).notes.some((note) => note.isHammerPullOrigin)).toBe(false);
      expect(result.issues).toMatchObject([{ kind: 'text', line: 1, column: 15, text: comment }]);
    },
  );

  test('reads bars in order when the empty strings are shorter', () => {
    const result = read(system('e|-0-1-2-3-|-5-|', '|---|---|'));
    expect(load(result).bars).toEqual(['1:0 1:1 1:2 1:3', '1:5']);
    expect(result.issues).toEqual([]);
  });

  test.each([
    ['|- 10 - 12 - 10 - 12 -|', '|- - - - - - - - -|', ['1:10 1:12 1:10 1:12']],
    ['|- 10 - 12 - 10 -|- 5 -|', '|- - - - - - -|- - -|', ['1:10 1:12 1:10', '1:5']],
    ['|- 10 - 12 - 10 - 12 -', '|- - - - - - - - -', ['1:10 1:12 1:10 1:12']],
    ['- 10 - 12 - 10 - 12 -', '- - - - - - - - -', ['1:10 1:12 1:10 1:12']],
  ])('keeps the notes of a longer string in a tab with spaces: %s', (first, others, bars) => {
    const result = read(system(`e${first}`, others));
    expect(load(result).bars).toEqual(bars);
    expect(result.issues).toEqual([]);
  });

  test.each([
    [['G|-0-|-5-|', 'D|-1-|-7-|', 'A|-0-|', 'E|-2-|'], ['1:0+2:1+3:0+4:2', '1:5+2:7']],
    [['e|-0-|-5-|', 'B|-1-|-7-|', 'G|---|', 'D|---|', 'A|---|', 'E|---|'], ['1:0+2:1', '1:5+2:7']],
    [['e|-0-|-5-|-7-|-8-|', 'B|---|', 'G|---|', 'D|---|', 'A|---|', 'E|---|'], ['1:0', '1:5', '1:7', '1:8']],
    [['e|-0-|- 5 - 7 -|', 'B|---|', 'G|---|', 'D|---|', 'A|---|', 'E|---|'], ['1:0', '1:5 1:7']],
    [['e|-0-|-5-|', 'B|-1-|-7-|', 'G|-0-|-6-|', 'D|-2-|', 'A|-3-|', 'E|---|'], ['1:0+2:1+3:0+4:2+5:3', '1:5+2:7+3:6']],
  ])('keeps last bars that only some strings have: %j', (lines, bars) => {
    const result = read(tab(...lines));
    expect(load(result).bars).toEqual(bars);
    expect(result.issues).toEqual([]);
  });

  test('reads what starts with a dash as music', () => {
    const closed = read(system('e|-0-1-2-3-| --2x--', '|---------|'));
    expect(load(closed).bars).toEqual(['1:0 1:1 1:2 1:3', '1:2 1:x']);
    expect(closed.issues).toEqual([]);
    const open = read(system('e---0--- --2x--', '-------'));
    expect(load(open).bars).toEqual(['1:0 1:2 1:x']);
    expect(open.issues).toEqual([]);
  });

  test.each([
    ['e|-0-|-1- x2 |', '|---|---|', ['1:0', '1:1']],
    ['e|-0-|-1- x2 |', '|---|', ['1:0', '1:1']],
    ['e|-0-|--- x2 |', '|---|---|', ['1:0', 'r']],
    ['e|-0-|-1- -3- 2x |', '|---|---|', ['1:0', '1:1 1:3']],
  ])('leaves out a comment inside the last bar: %s over %s', (first, others, bars) => {
    const result = read(system(first, others));
    expect(load(result).bars).toEqual(bars);
    const text = first.includes('2x') ? '2x |' : 'x2 |';
    expect(result.issues).toMatchObject([{ kind: 'text', line: 1, column: first.indexOf(text) + 1, text }]);
    expect(result.issues[0].message).toContain(`"${text}"`);
  });

  test('leaves out the same comment on several strings', () => {
    const result = read(tab('e|-0-| x2 |', 'B|-1-| x2 |', 'G|-0-| x2 |', 'D|---|', 'A|---|', 'E|---|'));
    expect(load(result).bars).toEqual(['1:0+2:1+3:0']);
    expect(result.issues).toMatchObject([1, 2, 3].map((line) => ({ kind: 'text', line, column: 8, text: 'x2 |' })));
  });

  test.each([
    ['e|-0-|-1- x2 |', '|---|-------|', ['1:0', '1:1 1:x 1:2'], 'x2', 11],
    ['e|-0-1- x2 -|', '|---------|', ['1:0 1:1 1:x 1:2'], 'x2', 9],
    ['e|-0-| x 2 |', '|---|-----|', ['1:0', '1:x 1:2'], 'x 2', 8],
    ['e|-0-| 2 x |', '|---|-----|', ['1:0', '1:2 1:x'], '2 x', 8],
    ['e|-0-|-1- 12x|', '|---|-------|', ['1:0', '1:1 1:12 1:x'], '12x', 11],
  ])('keeps the notes of what may be a repeat mark and says so: %s', (first, others, bars, text, column) => {
    const result = read(system(first, others));
    expect(load(result).bars).toEqual(bars);
    expect(result.issues).toMatchObject([{ kind: 'text', line: 1, column, text }]);
  });

  test('says so when every string has what may be a repeat mark', () => {
    const result = read(tab(...['e', 'B', 'G', 'D', 'A', 'E'].map((label) => `${label}|-0-| x2 |`)));
    expect(result.barCount).toBe(2);
    expect(result.noteCount).toBe(18);
    expect(result.issues).toMatchObject([1, 2, 3, 4, 5, 6].map((line) => ({ kind: 'text', line, column: 8, text: 'x2' })));
  });

  test('leaves out a comment after a bar line that only one string has', () => {
    const result = read(system('e|-1--|-2--| x2 |', '|---------|'));
    expect(load(result).bars).toEqual(['1:1 1:2']);
    expect(result.issues).toMatchObject([
      { kind: 'bar', line: 1, column: 7 },
      { kind: 'text', line: 1, text: 'x2 |' },
    ]);
  });

  test('leaves out a comment on a string that is a character shorter or longer', () => {
    for (const first of ['e|-0-1-2--| x2 |', 'e|-0-1-2----| x2 |']) {
      const result = read(system(first, '|---------|'));
      expect(load(result).bars).toEqual(['1:0 1:1 1:2']);
      expect(result.issues).toMatchObject([{ kind: 'text', line: 1, text: 'x2 |' }]);
    }
  });

  test.each(['play 2-3 times', 'x4 - slower', '2-3x', 'play 2--3 times'])('without a closing bar line: %s', (comment) => {
    for (const start of ['', '|']) {
      const result = read(system(`e${start}---0--- ${comment}`, `${start}-------`));
      expect(load(result).bars).toEqual(['1:0']);
      expect(result.issues).toMatchObject([{ kind: 'text', line: 1, column: 10 + start.length, text: comment }]);
    }
  });

  test.each([
    ['|-0-|-1-2', ['1:0', '1:1 1:2']],
    ['|-0-|5-7', ['1:0', '1:5 1:7']],
    ['|-0-- -1-2-', ['1:0 1:1 1:2']],
    ['- 0 - 1 - 2 -', ['1:0 1:1 1:2']],
  ])('keeps an open bar: %s', (first, bars) => {
    const result = read(system(`e${first}`, first.replace(/\d/g, '-')));
    expect(load(result).bars).toEqual(bars);
    expect(result.issues).toEqual([]);
  });
});

describe('input without a readable tab', () => {
  test.each(['', '\n\n', 'Hello there\nthis is a song', 'Am  F  C  G', '- one\n- two\n- three\n- four'])(
    'gives a result for %j',
    (text) => {
      expect(readTextTab(text).status).toBe('no-tab');
    },
  );

  test('says where the string lines are that do not make a tab', () => {
    const result = readTextTab(tab('e|-0-|', 'B|-1-|', 'G|-0-|'));
    expect(result).toMatchObject({ status: 'no-tab', issues: [{ line: 1 }, { line: 2 }, { line: 3 }] });
  });

  test('treats strings without a single note as no tab', () => {
    expect(readTextTab(tab(...Array<string>(6).fill('|-----|'))).status).toBe('no-tab');
  });

  test('refuses text over the size limit', () => {
    expect(readTextTab('-'.repeat(maxTextTabLength + 1))).toEqual({ status: 'too-long', maxLength: maxTextTabLength });
  });
});

describe('hostile input', () => {
  const fill = (piece: string) => piece.repeat(Math.ceil(maxTextTabLength / piece.length)).slice(0, maxTextTabLength);
  const sixLines = (piece: string) => {
    const width = Math.floor(maxTextTabLength / 6) - 2;
    return Array<string>(6).fill(`|${piece.repeat(Math.ceil(width / piece.length)).slice(0, width)}`).join('\n');
  };

  // A quadratic pass over this much text takes minutes, so the limit can be generous.
  test.each([
    ['one long line of dashes', fill('-')],
    ['spaces', fill(' ')],
    ['spaces inside a string', `|-${fill(' ').slice(3)}x`],
    ['tab characters', fill('\t')],
    ['line breaks', fill('\r\n')],
    ['digits', `|-${sixLines('9').replaceAll('\n|', '\n|-').slice(1, -20)}`],
    ['bar lines', sixLines('-|')],
    ['digits crossed by bar lines', tab(...Array<string>(4).fill(fill('-|').slice(0, 40_000)), `|-${'1'.repeat(39_000)}`)],
    ['bends', sixLines('-5b')],
    ['open marks', sixLines('-h/\\~r(')],
    ['notes with tab characters', sixLines('-5\t')],
    ['short string lines', fill('|-1\n')],
    ['labels', fill('E')],
    ['words after a string', `|-1-|${fill(' 2-3 a').slice(5)}`],
    ['labels of different widths', fill('D---1\nF#--1\nA---1\nD---1\n\n')],
    ['a deep indent', tab('D---1', 'A---1', 'D---1', `${fill('\t').slice(40)}F#--1`)],
    ['a whole song', fill(`${plain}\n\n`)],
    ['guitar and bass', fill(`${plain}\n\nG|-1-|\nD|---|\nA|---|\nE|---|\n\n`)],
    ['named guitar and bass blocks that touch', fill('E|1\nB|1\nG|1\nD|1\nA|1\nE|1\nG|1\nD|1\nA|1\nE|1\nB|1\n')],
    ['many short bars in blocks with different string counts', fill([4, 5, 6, 7, 8].map((n) => `|-1${'|-'.repeat(200)}\n`.repeat(n)).join('\n') + '\n')],
  ])('reads the largest input in linear time: %s', (_, text) => {
    const start = performance.now();
    const result = readTextTab(text);
    expect(result.status).not.toBe('too-long');
    expect(performance.now() - start).toBeLessThan(3000);
  }, 60_000);

  test('never puts input text in the alphaTex', () => {
    const empty = '|----------------------|';
    const result = read(tab('\\title "x"', '|-3--{v}--\\track "x"----|', empty, empty, empty, empty, empty));
    expect(result.alphaTex).not.toMatch(/track|title|"|\{v/);
    expect(load(result).score.title).toBe('');
    expect(load(result).notes).toHaveLength(result.noteCount);
  });

  test('writes alphaTex that alphaTab loads, with every note, for random string lines', () => {
    const random = seededRandom(17);
    const signs = '-----||0123456789hpbr/\\~xX()<>:*? \t';
    for (let n = 0; n < 400; n++) {
      const lines = Array.from({ length: 4 + (n % 5) }, () => {
        const width = 5 + Math.floor(random() * 60);
        return `|---${Array.from({ length: width }, () => signs[Math.floor(random() * signs.length)]).join('')}-1-|`;
      });
      const result = readTextTab(tab(...lines));
      if (result.status !== 'ok') continue;
      const loaded = load(result);
      expect(loaded.notes).toHaveLength(result.noteCount);
      expect(loaded.bars).toHaveLength(result.barCount);
    }
  });

  test('writes or reports every digit and dead note in random string lines', () => {
    const random = seededRandom(31);
    // Without bends, whose target number is part of the bend.
    const signs = '-----||0123456789hp/\\~xX()<>:*? \t';
    let checked = 0;
    for (let n = 0; n < 400; n++) {
      const lines = Array.from({ length: 6 }, () => {
        const width = 5 + Math.floor(random() * 60);
        return `|---${Array.from({ length: width }, () => signs[Math.floor(random() * signs.length)]).join('')}-1-|`;
      });
      const result = readTextTab(tab(...lines));
      if (result.status !== 'ok') continue;
      checked++;
      const written = load(result).notes.map((note) => (note.isDead ? 'x' : note.fret));
      // What may be a repeat mark is both written and reported.
      const reported = besidesNames(result.issues)
        .filter(({ message }) => !message.includes('read as notes'))
        .map(({ text }) => text);
      const count = (text: string) => text.replace(/[^\dx]/gi, '').length;
      expect(count(written.join() + reported.join())).toBe(count(lines.join()));
    }
    expect(checked).toBeGreaterThan(300);
  });

  test('accounts for every number in plain random tabs', () => {
    const random = seededRandom(23);
    for (let n = 0; n < 200; n++) {
      // Grid cells of three characters, a bar line every eight cells.
      const strings = Array.from({ length: 6 }, () =>
        Array.from({ length: 32 }, () => (random() < 0.25 ? Math.floor(random() * 25) : null)),
      );
      strings[0][0] = 7;
      const text = strings.map(
        (cells) => `|${cells.map((fret, i) => `${String(fret ?? '').padEnd(3, '-')}${i % 8 === 7 ? '|' : ''}`).join('')}`,
      );
      const expected = [0, 8, 16, 24].map((start) =>
        Array.from({ length: 8 }, (_, i) =>
          strings.flatMap((cells, s) => (cells[start + i] === null ? [] : [`${s + 1}:${cells[start + i]}`])).join('+'),
        )
          .filter(Boolean)
          .join(' '),
      );
      const result = read(tab(...text));
      expect(load(result).bars.map((bar) => bar.replace(/^(r ?)+/, ''))).toEqual(expected);
      expect(besidesNames(result.issues)).toEqual([]);
    }
  });
});

/** MIDI pitch of a name such as F#1, worked out apart from the reader. */
function openString(name: string): number {
  const natural = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[name[0]] ?? NaN;
  const accidental = name.includes('#') ? 1 : name.includes('b') ? -1 : 0;
  return 12 * (Number(name.at(-1)) + 1) + natural + accidental;
}

function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}
