// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { linesAt, makePdf, spreadAt, textAt } from './makePdf.ts';
import { maxTextPdfBytes, maxTextPdfPages, readTextPdf, type TextPdfResult } from './textPdf.ts';
import { readPdf } from './textPdfReader.ts';
import { readTextTab } from './textTab.ts';

type ReadTab = Extract<TextPdfResult, { status: 'ok' }>;

async function read(pdf: Uint8Array): Promise<ReadTab> {
  const result = await readPdf(pdf);
  if (result.status !== 'ok') throw new Error(`Expected a tab, got ${JSON.stringify(result)}`);
  return result;
}

/** The alphaTex the text tab reader makes of the lines as they were typed. */
function typed(lines: string[]): string {
  const result = readTextTab(lines.join('\n'));
  if (result.status !== 'ok') throw new Error('Expected a tab');
  return result.alphaTex;
}

const layoutIssues = ({ issues }: ReadTab) => issues.filter(({ kind }) => kind === 'layout').map(({ message }) => message);

const first = [
  'e|-------0-------|---12---10------|',
  'B|-----1---1-----|-----------13---|',
  'G|---0-------0---|-5h7------------|',
  'D|-2-----------2-|----------7b9---|',
  'A|-3-------------|-0--------------|',
  'E|---------------|----------------|',
];
const second = [
  'e|-0---3---|-------0-|',
  'B|---1---1-|-----1---|',
  'G|---------|---0-----|',
  'D|---------|-2-------|',
  'A|-3-------|---------|',
  'E|---------|-3-------|',
];

describe('lining up columns', () => {
  it('reads a fixed-width font', async () => {
    const result = await read(makePdf([{ content: linesAt(50, 700, first) }]));
    expect(result.text).toBe(first.join('\n'));
    expect(result.alphaTex).toBe(typed(first));
    expect(layoutIssues(result)).toEqual([]);
  });

  it('keeps gaps between separately placed parts of a line', async () => {
    const content = first.map((line, i) => spreadAt(50, 700 - i * 12, line, 6, { font: 'courier' }));
    const spaced = second.map((line, i) => textAt(50, 500 - i * 12, `${line.slice(0, 12)}   ${line.slice(12)}`));
    const result = await read(makePdf([{ content: [...content, ...spaced] }]));
    expect(result.text.split('\n').slice(0, 6)).toEqual(first);
    expect(result.text.split('\n').at(-6)).toBe('e|-0---3---|   -------0-|');
  });

  it.each(['helvetica', 'times'] as const)('counts characters when a tab was typed in %s', async (font) => {
    const result = await read(makePdf([{ content: linesAt(50, 700, first, { font }) }]));
    expect(result.text).toBe(first.join('\n'));
    expect(layoutIssues(result)).toEqual([]);
  });

  it('uses the place of each character when a proportional font stands on a grid', async () => {
    const content = first.map((line, i) => spreadAt(50, 700 - i * 12, line, 6.2));
    const result = await read(makePdf([{ content }]));
    expect(result.text).toBe(first.join('\n'));
    expect(layoutIssues(result)).toEqual([]);
  });

  it('goes by place when dashes were added in a proportional font until the bar lines matched', async () => {
    // In Helvetica "12" is as wide as 3.3 dashes, "7b9" as wide as 5 and "3" as wide as 1.7.
    const strings = [
      '|-------12-------|',
      '|-------3--------|',
      '|-----------------|',
      '|-7b9-----------|',
      '|-----------------|',
      '|-------3--------|',
    ];
    const { text, alphaTex, issues } = await read(
      makePdf([
        { content: [...linesAt(50, 700, [...'eBGDAE'], { font: 'helvetica' }), ...linesAt(60, 700, strings, { font: 'helvetica' })] },
      ]),
    );
    const bars = text.split('\n').map((line) => line.lastIndexOf('|'));
    expect(new Set(bars).size).toBe(1);
    expect(alphaTex).toContain('(12.1 3.2 3.6)');
    expect(alphaTex).toContain('7.4{b (0 4)}');
    expect(issues.filter(({ kind }) => kind === 'layout')).toEqual([]);
  });

  it('keeps opening bar lines together when names of different widths are typed in front of them', async () => {
    const lines = [
      'e|-------12-------3---|',
      'B|-------3--------3---|',
      'G|-------3--------3---|',
      'D|-7b9-----------3---|',
      'A|-----------------3---|',
      'E|-------3--------3---|',
    ];
    const result = await read(makePdf([{ content: linesAt(50, 700, lines, { font: 'helvetica' }) }]));
    expect(new Set(result.text.split('\n').map((line) => line.indexOf('|')))).toEqual(new Set([1]));
    expect(result.alphaTex).toContain('(12.1 3.2 3.3 3.6)');
    expect(result.alphaTex).toContain('(3.1 3.2 3.3 3.4 3.5 3.6)');
    expect(layoutIssues(result)).toEqual([]);
  });

  it.each([
    ['', ''],
    ['e ', 'B '],
  ])('keeps frets before the first dash in their column (names "%s" and "%s")', async (top, other) => {
    const names = [top, other, ...(other ? ['G ', 'D ', 'A ', 'E '] : ['', '', '', ''])];
    const strings = ['----3-------', '----3-------', '----3-------', '5---5---5---', '------------', '------------'];
    const lines = strings.map((string, i) => names[i] + string);
    const result = await read(makePdf([{ content: linesAt(50, 700, lines) }]));
    expect(result.text).toBe(lines.join('\n'));
    expect(result.alphaTex).toBe(typed(lines));
    expect(result.alphaTex).toContain('(3.1 3.2 3.3 5.4)');
    expect(layoutIssues(result)).toEqual([]);
  });

  it('keeps frets that every string starts with', async () => {
    const lines = ['0---3---', '1---3---', '0---0---', '2---0---', '3---2---', 'x---3---'];
    const result = await read(makePdf([{ content: linesAt(50, 700, lines) }]));
    expect(result.text).toBe(lines.join('\n'));
  });

  it('keeps frets after the last dash, but not words', async () => {
    const lines = ['e|---0---3', 'B|---1---5h7', 'G|---0---0', 'D|---2---0', 'A|---3---x', 'E|-------3'];
    const content = lines.map((line, i) => spreadAt(50, 700 - i * 12, line, 6.2));
    const result = await read(makePdf([{ content: [...content, textAt(140, 700, 'twice', { font: 'helvetica' })] }]));
    expect(result.text.split('\n').slice(1)).toEqual(lines.slice(1));
    expect(result.text.split('\n')[0]).toMatch(/^e\|---0---3 +twice$/);
    expect(result.alphaTex).toBe(typed(lines));
  });

  it('reports notes that almost line up but end up in different columns', async () => {
    // Each 3 is as close to 7.5 dashes after the bar line of the top string as whole dashes allow.
    const lines = [
      'e|-------3--------|',
      'B|------3---------|',
      'G|------3---------|',
      'D|------3---------|',
      'A|-12------------|',
      'E|------3---------|',
    ];
    const result = await read(makePdf([{ content: linesAt(50, 700, lines, { font: 'helvetica' }) }]));
    const bars = result.text.split('\n').map((line) => line.lastIndexOf('|'));
    expect(new Set(bars).size).toBe(1);
    expect(result.alphaTex).not.toContain('(3.1 3.2');
    expect(layoutIssues(result)).toEqual([expect.stringContaining('could not be lined up')]);
  });

  it.each([
    ['dashes', ['-----', '----', '----', '----', '-----', '----']],
    ['frets', ['', '', '', '', '', '']],
  ])('goes by place when strings without a closing bar line end in %s', async (_, ends) => {
    // The dashes are chosen so that the last 3 of each string stands in one place, as near as they allow.
    const starts = ['e|-----12------3', 'B|----3---------3', 'G|--------------3', 'D|----7b9-----3', 'A|--------------3', 'E|----3---------3'];
    const lines = starts.map((start, i) => start + ends[i]);
    const result = await read(makePdf([{ content: linesAt(50, 700, lines, { font: 'helvetica' }) }]));
    expect(layoutIssues(result)).toEqual([expect.stringContaining('could not be lined up')]);
  });

  it('reports a last chord that splits because frets of different widths end the strings', async () => {
    const lines = [
      'e|-----5---------------------------------------5h7',
      'B|----------------------------------------------5',
      'G|-------------7b9----------------------------7b9',
      'D|-------------5-----------------5------------5h7',
      'A|--------------------------------10----------12',
      'E|-----5------5-------------------------------5h7',
    ];
    const result = await read(makePdf([{ content: linesAt(50, 700, lines, { font: 'helvetica' }) }]));
    expect(layoutIssues(result)).toEqual([expect.stringContaining('could not be lined up')]);
  });

  it.each([
    ['frets right after a bar line', ['e|--0--|5-7-5-7', 'B|--1--|-------', 'G|--0--|x-x-x-x', 'D|--2--|-------', 'A|--3--|-------', 'E|-----|0-0-0-0']],
    ['frets right after the only bar line', ['e|5-7-5-7', 'B|-------', 'G|-------', 'D|-------', 'A|-------', 'E|0-0-0-0']],
    ['frets of different widths', ['e|---0---12', 'B|---1-----', 'G|---0---10', 'D|---2---3', 'A|---3---5h7', 'E|--------']],
    ['spaced dashes', ['e| - 5 - 7 -', 'B| - - - - -', 'G| - - - - -', 'D| - - - - -', 'A| - - - - -', 'E| - 0 - 0 -']],
    ...['repeat 2-3 times', '(repeat 2-3 times)', '2-3 times', 'x2-3', '(x2 - let ring)', '1st time - soft', '[2-3 times]'].map(
      (words): [string, string[]] => [
        `the words "${words}"`,
        [`e|---0---| ${words}`, 'B|---1---|', 'G|---0---|', 'D|---2---|', 'A|---3---|', 'E|-------|'],
      ],
    ),
  ])('accepts strings that were typed evenly and end in %s', async (_, lines) => {
    const result = await read(makePdf([{ content: linesAt(50, 700, lines, { font: 'helvetica' }) }]));
    expect(result.alphaTex).toBe(typed(lines));
    expect(layoutIssues(result)).toEqual([]);
  });

  it.each(['PM-----|', '---- Chorus ----', '---- Chorus 2 ----'])('does not count "%s" above the strings as a string', async (heading) => {
    const result = await read(makePdf([{ content: linesAt(50, 700, [heading, ...first], { font: 'helvetica' }) }]));
    expect(result.alphaTex).toBe(typed(first));
    expect(layoutIssues(result)).toEqual([]);
  });

  it.each([0, 1, 1.5, 2, 3])('keeps two-digit frets together when letters stand %s points apart', async (spacing) => {
    const lines = ['e|--12--3--|', 'B|--1---3--|', 'G|--10--0--|', 'D|--2---0--|', 'A|--3---2--|', 'E|------3--|'];
    const content = [`${spacing} Tc`, ...linesAt(50, 700, lines, { font: 'helvetica' })];
    const result = await read(makePdf([{ content }]));
    expect(result.text).toBe(lines.join('\n'));
    expect(result.alphaTex).toBe(typed(lines));
    expect(layoutIssues(result)).toEqual([]);
  });

  it('keeps spaces that the file leaves out between dashes', async () => {
    const lines = ['e| - 12- - 3 -', 'B| - 1 - - 3 -', 'G| - 0 - - 0 -', 'D| - 2 - - 0 -', 'A| - 3 - - 2 -', 'E| - - - - 3 -'];
    const content = lines.map((line, i) => {
      // Character widths of 10-point Helvetica.
      const width = (character: string) => ({ '|': 2.6, '-': 3.33, ' ': 2.78, G: 7.78, D: 7.22 })[character] ?? 5.56;
      let x = 50;
      return [...line]
        .map((character) => {
          const command = character === ' ' ? '' : textAt(x, 700 - i * 12, character, { font: 'helvetica' });
          x += width(character);
          return command;
        })
        .join('\n');
    });
    const result = await read(makePdf([{ content }]));
    expect(result.text).toBe(lines.join('\n'));
  });

  it.each([1, 2, 3])('keeps wide gaps that the file leaves out when letters stand %s points apart', async (spacing) => {
    const lines = ['e|--12--|      --3--|', 'B|--1---|      --3--|', 'G|--10--|      --0--|', 'D|--2---|      --0--|', 'A|--3---|      --2--|', 'E|------|      --3--|'];
    const content = lines.map((line, i) => {
      // Character widths of 10-point Helvetica.
      const width = (character: string) => ({ '|': 2.6, '-': 3.33, ' ': 2.78, G: 7.78, D: 7.22 })[character] ?? 5.56;
      let x = 50;
      return [...line]
        .map((character) => {
          const command = character === ' ' ? '' : textAt(x, 700 - i * 12, character, { font: 'helvetica' });
          x += width(character) + spacing;
          return command;
        })
        .join('\n');
    });
    const result = await read(makePdf([{ content }]));
    expect(result.text).toBe(lines.join('\n'));
  });

  it('reports a proportional block that lines up neither way', async () => {
    const lines = first.map((line, i) => (i === 2 ? line.replace('|-5', '|-----5') : line));
    const result = await read(makePdf([{ content: linesAt(50, 700, lines, { font: 'helvetica' }) }]));
    expect(result.issues.find(({ kind }) => kind === 'layout')).toMatchObject({
      page: 1,
      line: 1,
      text: first[0],
      message: expect.stringContaining('could not be lined up'),
    });
  });

  it('reads tabs on turned pages and leaves out text that is not level', async () => {
    const turned = first.map((line, i) => `BT /courier 10 Tf 0 1 -1 0 ${100 + i * 12} 50 Tm (${line}) Tj ET`);
    const result = await read(makePdf([{ rotate: 90, content: [...turned, textAt(300, 300, 'Copy')] }]));
    expect(result.text).toBe(first.join('\n'));
    expect(layoutIssues(result)).toEqual([expect.stringContaining('4 characters on page 1')]);
  });

  it('follows the text operators of the file', async () => {
    const [top, ...rest] = first;
    const content = [
      'q 0.5 0 0 0.5 20 20 cm BT /courier 20 Tf 24 TL 100 1300 Td',
      `[(${top.slice(0, 5)}) 0 (${top.slice(5)})] TJ`,
      ...rest.map((line) => `(${line}) '`),
      'ET Q',
      textAt(50, 740, 'Title'),
    ];
    const result = await read(makePdf([{ content }]));
    expect(result.text).toBe(['Title', ...first].join('\n'));
  });

  it('reads bold text that was drawn twice once', async () => {
    const result = await read(
      makePdf([{ content: [...linesAt(50, 700, first), ...linesAt(50.3, 700, first)] }]),
    );
    expect(result.text).toBe(first.join('\n'));
  });
});

describe('pages and blocks', () => {
  it('reads several pages with headers between the blocks', async () => {
    const header = (page: number) => textAt(200, 800, `Morning Steps, page ${page}`, { font: 'times' });
    const result = await read(
      makePdf([
        { content: [header(1), ...linesAt(50, 700, first)] },
        { content: [header(2), ...linesAt(50, 780, second)] },
      ]),
    );
    expect(result).toMatchObject({ pageCount: 2, barCount: 4 });
    expect(result.alphaTex).toBe(typed([...first, '', ...second]));
    expect(result.issues.map(({ kind, page, text }) => [kind, page, text])).toEqual([
      ['text', 1, 'Morning Steps, page 1'],
      ['text', 2, 'Morning Steps, page 2'],
    ]);
  });

  it('separates systems that only have more space between them', async () => {
    const mixed = [...first, ...second.slice(0, 4)];
    const content = mixed.map((line, i) => textAt(50, 700 - i * 12 - (i >= 6 ? 12 : 0), line));
    const { text } = await read(makePdf([{ content }]));
    expect(text).toBe([...first, '', ...second.slice(0, 4)].join('\n'));
  });

  it('does not take wide line spacing for a gap', async () => {
    const { text } = await read(makePdf([{ content: linesAt(50, 700, first, { leading: 30 }) }]));
    expect(text).toBe(first.join('\n'));
  });

  it('reads two columns one after the other and says so', async () => {
    const content = [
      textAt(200, 800, 'A heading that runs across both columns'),
      ...linesAt(40, 700, second),
      ...linesAt(40, 600, first.map((line) => line.slice(0, 18))),
      ...linesAt(300, 700, second),
    ];
    const result = await read(makePdf([{ content }]));
    expect(result.alphaTex).toBe(typed([...second, '', ...first.map((line) => line.slice(0, 18)), '', ...second]));
    expect(layoutIssues(result)).toEqual([expect.stringContaining('two columns')]);
  });

  it('reads columns and full-width tabs of different widths on one page', async () => {
    const narrow = ['e|--0--|', 'B|--1--|', 'G|--0--|', 'D|--2--|', 'A|--3--|', 'E|-----|'];
    const wide = ['e|--0----5--|', 'B|--1----5--|', 'G|--0----5--|', 'D|--2----7--|', 'A|--3----7--|', 'E|-------5--|'];
    const content = [
      ...linesAt(50, 700, narrow.map((line) => `${line}    ${line}`)),
      ...linesAt(50, 600, wide.map((line) => `${line}    ${line}`)),
      ...linesAt(50, 500, first),
    ];
    const result = await read(makePdf([{ content }]));
    expect(result.alphaTex).toBe(typed([narrow, wide, narrow, wide, first].flatMap((tab) => [...tab, ''])));
    expect(result.issues.map(({ kind }) => kind)).toEqual(['layout']);
  });

  it.each([
    ['named strings, half a line lower', second, 6, 12],
    ['named strings, some lines and a half lower', second, 42, 12],
    ['named strings with other line spacing', second, 0, 14],
    ['strings without names, half a line lower', second.map((line) => line.slice(1)), 6, 12],
  ])('reads two columns at different heights: %s', async (_, lines, lower, leading) => {
    const content = [
      textAt(200, 800, 'A heading that runs across both columns'),
      ...linesAt(50, 700, lines),
      ...linesAt(300, 700 - lower, lines, { leading }),
    ];
    const result = await read(makePdf([{ content }]));
    expect(result.alphaTex).toBe(typed([...lines, '', ...lines]));
    expect(layoutIssues(result)).toEqual([expect.stringContaining('two columns')]);
  });

  const unnamed = second.map((line) => line.slice(1));
  const bass = ['G|---5---|-----5-|', 'D|-5---5-|---7---|', 'A|-------|-5-----|', 'E|-3-----|-------|'];
  const unnamedBass = bass.map((line) => line.slice(1));

  it.each([
    ...[1, 2, 3, 4, 5].map((lower): [string, string[], number, number] => [`strings without names, ${lower} lower`, unnamed, lower * 12, 12]),
    ...[3, 4, 5].map((lower): [string, string[], number, number] => [`named strings, ${lower} lower`, second, lower * 12, 12]),
    ...[1, 2, 3].map((lower): [string, string[], number, number] => [`four named strings, ${lower} lower`, bass, lower * 12, 12]),
    ...[13, 15].map((leading): [string, string[], number, number] => [`strings without names, ${leading} points apart`, unnamed, 0, leading]),
    ...[14, 15, 16].map((leading): [string, string[], number, number] => [`four named strings, ${leading} points apart`, bass, 0, leading]),
  ])('reads two columns that share some rows: %s', async (_, lines, lower, leading) => {
    const content = [...linesAt(50, 700, lines), ...linesAt(300, 700 - lower, lines, { leading })];
    const result = await read(makePdf([{ content }]));
    expect(result.text).toBe([...lines, '', ...lines].join('\n'));
    expect(result.alphaTex).toBe(typed([...lines, '', ...lines]));
    expect(layoutIssues(result)).toEqual([expect.stringContaining('two columns')]);
  });

  it('reads two columns when the right one is higher', async () => {
    const content = [...linesAt(50, 676, unnamed), ...linesAt(300, 700, unnamed)];
    const result = await read(makePdf([{ content }]));
    expect(result.text).toBe([...unnamed, '', ...unnamed].join('\n'));
  });

  it.each([5.5, 6])('separates a tab from one that starts beside its end, %s lines lower', async (lower) => {
    const content = [...linesAt(50, 700, second), ...linesAt(300, 700 - lower * 12, second)];
    const result = await read(makePdf([{ content }]));
    expect(result.text).toBe([...second, '', ...second].join('\n'));
    expect(result.alphaTex).toBe(typed([...second, '', ...second]));
    expect(layoutIssues(result)).toEqual([]);
  });

  const shortBass = bass.map((line) => line.slice(0, 10));
  it.each([
    ['a title beside the last string', second, 'Chorus', 300, 5, 12],
    ['a palm mute beside the last string', second, 'PM----|', 300, 5, 12],
    ['a title beside the last of four strings', bass, 'Chorus', 300, 3, 12],
    ['a title beside the last of four short strings', shortBass, 'Chorus', 300, 3, 12],
    ['a title a little higher above the right tab', second, 'Chorus', 300, 5, 14],
    ['a mark beside the last string, half a line above the right tab', second, 'x2', 300, 5, 6],
    ['text beside the first string of the right tab', second, 'Fine', 50, 6, 12],
    ['text beside the first of four strings of the right tab', bass, 'Fine', 50, 4, 12],
  ])('separates a tab from one that starts beside its end, with %s', async (_, lines, text, x, line, below) => {
    const end = 700 - (lines.length - 1) * 12;
    const content = [...linesAt(50, 700, lines), textAt(x, 700 - line * 12, text), ...linesAt(300, end - below, lines)];
    const result = await read(makePdf([{ content }]));
    expect(result.alphaTex).toBe(typed([...lines, '', ...lines]));
    expect(layoutIssues(result)).toEqual([]);
  });

  const dotted = ['G||---5---|-----5-|', 'D||o5---5-|---7---|', 'A||o------|-5-----|', 'E||-3-----|-------|'];
  it.each([
    ...[6, 12, 18, 24, 30, 36].map((lower): [string, string[], number] => ['named', dotted, lower]),
    ...[6, 12, 18, 24, 30, 36].map((lower): [string, string[], number] => ['unnamed', dotted.map((line) => line.slice(1)), lower]),
    ['slides', ['G|s-5-----|', 'D|s-5---5-|', 'A|s-7-----|', 'E|s-3-----|'], 12],
  ])('reads two columns of strings that open with a letter: %s', async (_, lines, lower) => {
    const result = await read(makePdf([{ content: [...linesAt(50, 700, lines), ...linesAt(300, 700 - lower, lines)] }]));
    expect(result.text).toBe([...lines, '', ...lines].join('\n'));
    expect(result.alphaTex).toBe(typed([...lines, '', ...lines]));
    expect(layoutIssues(result)).toEqual([expect.stringContaining('two columns')]);
  });

  it.each([42, 48])('separates tabs with repeat dots when one starts beside the end of the other, %s points lower', async (lower) => {
    const content = [...linesAt(50, 700, dotted), ...linesAt(300, 700 - lower, dotted)];
    const result = await read(makePdf([{ content }]));
    expect(result.text).toBe([...dotted, '', ...dotted].join('\n'));
    expect(result.alphaTex).toBe(typed([...dotted, '', ...dotted]));
  });

  it.each(
    ['o', 's', 'v', '='].flatMap((sign) => [3, 4, 8].map((gap): [string, number] => [sign, gap])),
  )('keeps one tab together when some strings open with "%s" and have a gap of %s spaces', async (sign, gap) => {
    const lines = [...'eBGDAE'].map(
      (name) => `${name}||${'GD'.includes(name) ? sign : '-'}--5---|${' '.repeat(gap)}|---5---|`,
    );
    const result = await read(makePdf([{ content: linesAt(50, 700, lines) }]));
    expect(result.text).toBe(lines.join('\n'));
    expect(result.alphaTex).toBe(typed(lines));
    expect(layoutIssues(result)).toEqual([]);
  });

  it('separates a tab from a lower one on the left that has a bracket beside the last string', async () => {
    const content = [...linesAt(300, 700, second), textAt(56, 640, '|-3-|'), ...linesAt(50, 628, second)];
    const result = await read(makePdf([{ content }]));
    expect(result.alphaTex).toBe(typed([...second, '', ...second]));
    expect(layoutIssues(result)).toEqual([]);
  });

  it('says so when it is unclear whether there are two tabs side by side', async () => {
    const content = [...linesAt(50, 700, unnamed), ...linesAt(300, 688, unnamedBass)];
    const result = await read(makePdf([{ content }]));
    expect(layoutIssues(result)).toEqual([expect.stringContaining('may have two tabs side by side')]);
  });

  it.each(['PM-----|', '|-3-|'])('keeps one tab with a wide gap below "%s" together, also with other tabs near it', async (mark) => {
    const wide = unnamed.map((line) => `${line}      ${line}`);
    const content = [
      textAt(50, 712, mark),
      ...linesAt(50, 700, wide),
      ...linesAt(50 + 27 * 6, 600, unnamed),
      ...linesAt(50, 500, unnamed),
    ];
    const result = await read(makePdf([{ content }]));
    expect(result.text.split('\n').slice(1).map((line) => line.trim())).toEqual([...wide, '', ...unnamed, '', ...unnamed]);
    expect(layoutIssues(result)).toEqual([]);
  });

  it.each([
    ['the right', 50 + 16 * 6],
    ['the left', 50 + 6],
  ])('keeps one tab with a wide gap below a bracket above %s part together', async (_, x) => {
    const wide = ['e|--5-----|     |--------|', ...[...'BGDAE'].map((name) => `${name}|--------|     |-3------|`)];
    const result = await read(makePdf([{ content: [textAt(x, 712, '|--3---|'), ...linesAt(50, 700, wide)] }]));
    expect(result.text.split('\n').slice(1).map((line) => line.trim())).toEqual(wide);
    expect(layoutIssues(result)).toEqual([]);
  });

  it('reads systems at different sides of the page from top to bottom', async () => {
    const other = first.map((line) => line.slice(0, 18));
    const content = [...linesAt(50, 700, second), ...linesAt(300, 600, other), ...linesAt(50, 500, second)];
    const result = await read(makePdf([{ content }]));
    expect(result.alphaTex).toBe(typed([...second, '', ...other, '', ...second]));
    expect(layoutIssues(result)).toEqual([]);
  });

  it.each(['---', '|--'])('does not take frets after a wide gap and before "%s" for the names of a second column', async (next) => {
    const lines = [3, 5, 4, 5, 3, 3].map((fret, i) => `${'eBGDAE'[i]}|-------|    ${fret}${next}${fret}---|`);
    const result = await read(makePdf([{ content: linesAt(50, 700, lines) }]));
    expect(result.text).toBe(lines.join('\n'));
    expect(result.alphaTex).toBe(typed(lines));
    expect(layoutIssues(result)).toEqual([]);
  });

  it('reads a second column whose strings are numbered', async () => {
    const lines = second.map((line, i) => `${i + 1}${line.slice(1)}`);
    const result = await read(makePdf([{ content: [...linesAt(50, 700, lines), ...linesAt(300, 700, lines)] }]));
    expect(result.text).toBe([...lines, '', ...lines].join('\n'));
  });

  it('points to a line of the text when the last page is damaged', async () => {
    const pdf = makePdf([{ content: linesAt(50, 700, first) }, { content: linesAt(50, 700, first) }]);
    // The second page is no longer in the file.
    const damaged = new TextDecoder('latin1').decode(pdf).replace('/Kids [6 0 R 8 0 R]', '/Kids [6 0 R 99 0 R]');
    const result = await read(Uint8Array.from(damaged, (character) => character.charCodeAt(0)));
    expect(result.text).toBe(first.join('\n'));
    expect(result.issues).toEqual([
      expect.objectContaining({ kind: 'layout', page: 2, line: 6, message: 'Page 2 is damaged and was left out.' }),
    ]);
  });

  it('names the pages without text', async () => {
    const result = await read(makePdf([{ content: linesAt(50, 700, first) }, { content: ['0 0 50 50 re f'] }]));
    expect(result.issues.find(({ page }) => page === 2)?.message).toBe('There is no text on page 2.');
  });
});

describe('files that cannot be read', () => {
  it('tells a PDF without text from one without a tab', async () => {
    expect(await readPdf(makePdf([{ content: ['0 0 100 100 re f'] }]))).toEqual({
      status: 'no-text',
      pageCount: 1,
      message: expect.stringMatching(/picture.*no text.*scanning app.*MusicXML/),
    });
    expect(await readPdf(makePdf([{ content: [textAt(50, 700, 'Only words here')] }]))).toMatchObject({
      status: 'no-tab',
      text: 'Only words here',
    });
  });

  it('asks for a password', async () => {
    const pdf = makePdf([{ content: linesAt(50, 700, first) }], { encrypted: true });
    expect(await readPdf(pdf)).toEqual({ status: 'password' });
  });

  it('answers for damaged files', async () => {
    const pdf = makePdf([{ content: linesAt(50, 700, first) }]);
    expect(await readPdf(new Uint8Array())).toEqual({ status: 'damaged' });
    expect(await readPdf(new TextEncoder().encode('Not a PDF at all'))).toEqual({ status: 'damaged' });
    expect(await readPdf(pdf.slice(0, 300))).toEqual({ status: 'damaged' });
  });

  it('stops at the page and text limits', async () => {
    const page = { content: [textAt(50, 700, 'x')] };
    expect(await readPdf(makePdf(Array(maxTextPdfPages + 1).fill(page)))).toEqual({
      status: 'too-many-pages',
      pageCount: maxTextPdfPages + 1,
      maxPages: maxTextPdfPages,
    });
    const long = { content: Array(3000).fill(textAt(50, 700, '-'.repeat(80))) };
    expect(await readPdf(makePdf([long]))).toMatchObject({ status: 'too-long' });
  });
});

describe('the worker', () => {
  class FakeWorker extends EventTarget {
    static last: FakeWorker | null = null;
    postMessage = vi.fn();
    terminate = vi.fn();
    constructor() {
      super();
      FakeWorker.last = this;
    }
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('is not started for a file that is too large', async () => {
    const start = vi.fn();
    vi.stubGlobal('Worker', start);
    const result = await readTextPdf(new Blob([new Uint8Array(maxTextPdfBytes + 1)]));
    expect(result).toEqual({ status: 'too-large', maxBytes: maxTextPdfBytes });
    expect(start).not.toHaveBeenCalled();
  });

  it('answers when the file can no longer be read or the worker does not start', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const moved = new Blob(['%PDF']);
    moved.arrayBuffer = () => Promise.reject(new DOMException('Gone', 'NotReadableError'));
    expect(await readTextPdf(moved)).toEqual({ status: 'failed' });

    vi.stubGlobal('Worker', function () {
      throw new DOMException('Blocked', 'SecurityError');
    });
    expect(await readTextPdf(new Blob(['%PDF']))).toEqual({ status: 'failed' });
  });

  it('is stopped after an answer, an error or too much time', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('Worker', FakeWorker);
    const start = async () => {
      FakeWorker.last = null;
      const result = readTextPdf(new Blob(['%PDF']));
      const worker = await vi.waitUntil(() => FakeWorker.last);
      return { result, worker };
    };

    const answered = await start();
    answered.worker.dispatchEvent(new MessageEvent('message', { data: { targetName: 'main' } }));
    answered.worker.dispatchEvent(new MessageEvent('message', { data: { riffbookResult: { status: 'password' } } }));
    expect(await answered.result).toEqual({ status: 'password' });
    expect(answered.worker.terminate).toHaveBeenCalled();

    const broken = await start();
    broken.worker.dispatchEvent(new Event('error'));
    expect(await broken.result).toEqual({ status: 'failed' });
    expect(broken.worker.terminate).toHaveBeenCalled();

    const stuck = await start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await stuck.result).toEqual({ status: 'timed-out' });
    expect(stuck.worker.terminate).toHaveBeenCalled();
  });
});
