/**
 * Rebuilds lines of text from the characters of PDF pages.
 *
 * A tab only means something while its columns line up, so the lines of a tab block are laid out together:
 * - Characters that stand on an even grid, as with a fixed-width font, go to the column of their place.
 * - Other blocks, as with a proportional font, are laid out either by counting characters or by place,
 *   whichever makes the bar lines and open ends of the strings agree. If neither does, or if notes that almost line up
 *   end up in different columns when laid out by place, that is reported.
 */

import type { PdfGlyph, PdfPage } from './pdfGlyphs.ts';

export interface PdfTextIssue {
  /** 1-based line in the text. */
  line: number;
  text: string;
  message: string;
}

export interface PdfText {
  lines: string[];
  /** The page of each line. */
  pages: number[];
  issues: PdfTextIssue[];
}

/** Characters on one baseline, from left to right. */
type Row = PdfGlyph[];

interface StringRow {
  /** Everything before the string, usually its name. */
  label: Row;
  /** From the first to the last dash or bar line, with the frets and marks right before and after them. */
  core: Row;
  tail: Row;
  /** Whether it has a name and an opening bar line, used to tell strings from a heading next to them. */
  shape: string;
  /** Whether the string goes on after its last bar line. Words such as "2-3 times" stand apart from that bar line. */
  isOpen: boolean;
}

/** A visible character and its column, or its left edge on the page. */
interface Placed {
  text: string;
  place: number;
}

/** Shares of the font size. */
const touching = 0.15;
const usualSpace = 0.28;
const gutter = 1.5;

const maxColumns = 2000;
const minColumnRows = 4;

/** Returns null when the text gets longer than `maxLength`. */
export function layOutPages(pages: PdfPage[], maxLength: number): PdfText | null {
  const text: PdfText = { lines: [], pages: [], issues: [] };
  let length = 0;

  for (const { number, glyphs, slanted } of pages) {
    const add = (line: string) => {
      text.lines.push(line);
      text.pages.push(number);
      length += line.length + 1;
    };
    const report = (message: string, line = 0, about = '') =>
      text.issues.push({ line: firstLine + line, text: about, message });

    if (text.lines.length > 0) add('');
    const firstLine = text.lines.length + 1;
    if (slanted > 0) {
      report(`Left out: ${slanted} characters on page ${number} that do not run from left to right.`);
    }

    const { parts, hasColumns, isUnclear } = splitColumns(toRows(glyphs));
    if (hasColumns) {
      report(`Page ${number} looks like it has two columns. The left one was read first.`);
    }
    if (isUnclear) {
      report(`Page ${number} may have two tabs side by side. They were read as one, so notes may be in the wrong place.`);
    }
    if (parts.length === 0) {
      add('');
      report(`There is no text on page ${number}.`);
    }
    for (const [i, rows] of parts.flatMap(separateTabs).entries()) {
      if (i > 0) add('');
      for (const block of toBlocks(rows)) {
        const start = text.lines.length + 1 - firstLine;
        const { lines, problem } = layOutBlock(block);
        lines.forEach(add);
        if (problem) report(problem, start, lines[0].trim());
        if (length > maxLength) return null;
      }
    }
  }
  return text;
}

// Rows and columns of a page

function toRows(glyphs: PdfGlyph[]): Row[] {
  const rows: Row[] = [];
  for (const glyph of [...glyphs].sort((a, b) => a.y - b.y)) {
    const first = rows.at(-1)?.[0];
    if (first && glyph.y - first.y <= 0.3 * Math.min(glyph.size, first.size)) rows.at(-1)!.push(glyph);
    else rows.push([glyph]);
  }
  return rows
    .map((row) => {
      row.sort((a, b) => a.x - b.x);
      // Bold text is sometimes made by drawing it twice, slightly apart.
      return row.filter(
        ({ text, x, size }, i) => !(i > 0 && row[i - 1].text === text && x - row[i - 1].x < 0.1 * size),
      );
    })
    .filter((row) => row.some(isVisible));
}

/** Splits a page with two tabs side by side into parts, in reading order. */
function splitColumns(rows: Row[]): { parts: Row[][]; hasColumns: boolean; isUnclear: boolean } {
  const ownStarts = rows.map(secondStringStart);
  const starts = ownStarts.filter((x) => x !== null).sort((a, b) => a - b);
  const { middle, isUnclear } =
    starts.length < minColumnRows ? unevenStart(rows) : { middle: starts[starts.length >> 1], isUnclear: false };
  if (middle === null) return { parts: rows.length ? [rows] : [], hasColumns: false, isUnclear };

  const parts: Row[][] = [];
  let left: Row[] = [];
  let right: Row[] = [];
  let across: Row[] = [];
  const closeBand = () => {
    parts.push(...[left, right, across].filter((part) => part.length > 0));
    left = [];
    right = [];
    across = [];
  };
  for (const [i, row] of rows.entries()) {
    const sides = cutRow(row, ownStarts[i] ?? middle);
    if (!sides) {
      // A heading or a wide tab that runs across both columns.
      if (left.length > 0 || right.length > 0) closeBand();
      across.push(row);
      continue;
    }
    if (across.length > 0) closeBand();
    if (sides.before.length) left.push(sides.before);
    if (sides.after.length) right.push(sides.after);
  }
  closeBand();
  return { parts, hasColumns: true, isUnclear: false };
}

/** The parts of a row before and after the start of the right column, or null when it runs across both. */
function cutRow(row: Row, middle: number): { before: Row; after: Row } | null {
  const visible = row.filter(isVisible);
  const cut = middle - visible[0].size / 2;
  const last = visible.findLast(({ x }) => x < cut);
  const hasAfter = visible[visible.length - 1].x >= cut;
  if (last && last.x + last.width > cut - (hasAfter ? last.size / 2 : 0)) return null;
  return {
    before: last ? row.filter(({ x }) => x < cut) : [],
    after: hasAfter ? row.filter(({ x }) => x >= cut) : [],
  };
}

/**
 * Where the right one of two tabs starts that stand side by side at different heights, or null. Rows with a string of
 * both also look like one tab with a wide gap, so each tab needs a string that stands alone. When only one of them has
 * such a string, it is unclear whether there are two, unless that is a single row on top that can be a "|--3--|".
 */
function unevenStart(rows: Row[]): { middle: number | null; isUnclear: boolean } {
  const starts = rows.flatMap((row) => {
    const visible = row.filter(isVisible);
    return visible
      .filter(
        (glyph, i) => (i === 0 || gapBetween(visible[i - 1], glyph) >= gutter) && startsLikeString(visible.slice(i)),
      )
      .map(({ x, size }) => ({ x, size }));
  });
  let isUnclear = false;
  let tried = -Infinity;
  for (const { x: middle, size } of starts.sort((a, b) => a.x - b.x)) {
    // Strings of one tab can start a little apart.
    if (middle - tried < size / 2) continue;
    tried = middle;
    const sides = rows.map((row) => cutRow(row, middle));
    const before = sides.map((side) => side?.before.filter(isVisible) ?? []);
    const after = sides.map((side) => side?.after.filter(isVisible) ?? []);
    const rightTabs = findTabs(after, middle);
    if (rightTabs.length === 0) continue;
    for (const left of findTabs(before)) {
      for (const right of rightTabs) {
        if (left[0] > right[right.length - 1] || right[0] > left[left.length - 1]) continue;
        const leftAlone = left.filter((i) => !looksLikeString(after[i]));
        const rightAlone = right.filter((i) => !looksLikeString(before[i]));
        if (leftAlone.length > 0 && rightAlone.length > 0) return { middle, isUnclear: false };
        const [first, ...others] = [...leftAlone, ...rightAlone];
        if (first === undefined) continue;
        const isBracketAbove =
          others.length === 0 && (first === left[0] || first === right[0]) && isBracket([...before[first], ...after[first]]);
        if (!isBracketAbove) isUnclear = true;
      }
    }
  }
  return { middle: null, isUnclear };
}

/**
 * The tabs in one column, each as the indexes of its strings. All strings of a tab start at about the same place and are
 * about as long, unlike a "|-3-|" above them.
 */
function findTabs(column: Row[], start?: number): number[][] {
  const indexes = new Map(column.map((row, i) => [row, i]));
  return toBlocks(column.filter((row) => row.length > 0))
    .map((block) => {
      const edge = start ?? block.map(([{ x }]) => x).sort((a, b) => a - b)[block.length >> 1];
      const widths = block.map((row) => row[row.length - 1].x - row[0].x);
      const widest = widths.reduce((most, width) => Math.max(most, width), 0);
      return block
        .filter(
          (row, i) =>
            startsLikeString(row) && Math.abs(row[0].x - edge) <= row[0].size && widths[i] >= widest / 2,
        )
        .map((row) => indexes.get(row)!);
    })
    .filter((strings) => strings.length >= minColumnRows);
}

/** Whether a row can be the "|--3--|" of triplets. A string with one note looks the same. */
function isBracket(row: Row): boolean {
  return /^(?:\|[-‐-―−]+\d+[-‐-―−]+\|)+$/.test(row.filter(isVisible).map(({ text }) => text).join(''));
}

/** Leaves out rows such as "PM----|" and "---- Chorus ----". */
function startsLikeString(row: Row): boolean {
  return looksLikeString(row) && hasStringStart(row);
}

/** Besides the usual signs, a string can have single letters, such as the "o" of repeat dots and the "s" of slides. */
function hasStringStart(row: Row): boolean {
  const text = row.filter(isVisible).map((glyph) => glyph.text).join('');
  return (
    row.some(isStringSign) &&
    /^(?:[A-G][#♯b♭]?)?(?:[\d:.)]{0,2}\|(?:[-|‐-―−\dhpbrx/\\~()<>:*]|[ost](?=[-|‐-―−\d/\\~()<>:*])){2}|(?:[-|‐-―−\dhpbrx/\\~()<>:*]|[ost](?=[-|‐-―−\d/\\~()<>:*]))+$)/i.test(text)
  );
}

/** Where a second named string starts in a row that has two of them side by side, or null. */
function secondStringStart(row: Row): number | null {
  const visible = row.filter(isVisible);
  let start = 0;
  let isNumbered = true;
  for (let i = 1; i <= visible.length; i++) {
    const previous = visible[i - 1];
    if (i < visible.length && visible[i].x - previous.x - previous.width < gutter * previous.size) continue;
    const part = visible.slice(start, i).map(({ text }) => text).join('');
    // A digit is only a name in front of a bar line or colon, and next to a string that is numbered too. Otherwise it
    // is a fret after a wide gap.
    if (!/^(?:[A-Ga-g][#♯b♭]?\d?|[1-8](?=[|:]))[|:]?[-|‐-―−].*[-|‐-―−]/.test(part)) return null;
    if (!isNumbered && /^\d/.test(part)) return null;
    if (start > 0) return visible[start].x;
    isNumbered = /^\d/.test(part);
    start = i;
  }
  return null;
}

/** Groups neighbouring string lines. Any other row is a block of its own, and an empty one is an empty line. */
function toBlocks(rows: Row[]): Row[][] {
  const isString = rows.map(looksLikeString);
  /** The distance to the row above when both are string lines. */
  const gaps = rows.map((row, i) => (i > 0 && isString[i] && isString[i - 1] ? row[0].y - rows[i - 1][0].y : null));
  const blocks: Row[][] = [];
  rows.forEach((row, i) => {
    const gap = gaps[i];
    if (gap === null) {
      blocks.push([row]);
      return;
    }
    // Two systems can follow each other with only some more space between them.
    if (gap > 1.5 * Math.min(gaps[i - 1] ?? Infinity, gaps[i + 1] ?? Infinity)) blocks.push([], [row]);
    else blocks.at(-1)!.push(row);
  });
  return blocks;
}

/** Cuts rows where a tab starts right below the end of another one that stands beside it. */
function separateTabs(rows: Row[]): Row[][] {
  const parts: Row[][] = [];
  let part: Row[] = [];
  for (const [i, row] of rows.entries()) {
    if (!startsBesideTab(rows, i)) {
      part.push(row);
      continue;
    }
    const above = takeTextOf(row, part.pop()!);
    const below = takeTextOf(rows[i - 1], row);
    // Text such as "PM----|" would count as a string if it stood next to the strings.
    parts.push([...part, above.rest], [below.text, above.text].filter(({ length }) => length > 0));
    part = [below.rest];
  }
  return [...parts, part].filter(({ length }) => length > 0);
}

/** Whether a tab starts at this row beside the one above it. A single row such as "|-3-|" is not a tab. */
function startsBesideTab(rows: Row[], i: number): boolean {
  if (i < 2 || i + 1 >= rows.length) return false;
  const near = rows.slice(i - 2, i + 2);
  if (!near.every(looksLikeString)) return false;
  const [before, between, after] = near.slice(1).map((row, n) => row[0].y - near[n][0].y);
  // More space already sets them apart.
  if (Math.max(before, between, after) > 1.5 * Math.min(before, after)) return false;
  const [a, b, c, d] = near.map(stringExtent);
  if (!a || !b || !c || !d) return false;
  const { size } = rows[i][0];
  const areAlike = (one: typeof a, other: typeof a) =>
    Math.abs(one.start - other.start) <= size &&
    Math.min(one.end - one.start, other.end - other.start) >= Math.max(one.end - one.start, other.end - other.start) / 2;
  return areAlike(a, b) && areAlike(c, d) && (b.end <= c.start || c.end <= b.start);
}

/** Takes the text out of a row that stands where the tab of a neighbouring row is, such as the title of that tab. */
function takeTextOf(neighbour: Row, row: Row): { text: Row; rest: Row } {
  const own = stringExtent(row)!;
  const other = stringExtent(neighbour)!;
  const isBeside = ([{ x, size }]: Row) => (other.start > own.start ? x >= other.start - size : x < other.end);
  const parts = splitAtGaps(row);
  return { text: parts.filter(isBeside).flat(), rest: parts.filter((part) => !isBeside(part)).flat() };
}

/** From where to where the first string of a row goes, without the text beside it. */
function stringExtent(row: Row): { start: number; end: number } | null {
  const [first, ...others] = splitAtGaps(row).filter(canBeString);
  const string = first && isBracket(first) ? (others.find(([{ text }]) => /[A-G]/i.test(text)) ?? first) : first;
  const last = string?.findLast(isVisible);
  return string && last ? { start: string[0].x, end: last.x + last.width } : null;
}

/** Whether a part of a row can belong to a string, also with signs that are not known. Words and "PM----|" cannot. */
function canBeString(part: Row): boolean {
  const text = part.filter(isVisible).map((glyph) => glyph.text).join('');
  return (
    hasStringStart(part) ||
    (/^(?:[A-G][#♯b♭]?)?(?:\||(?:sl|[a-z](?![a-z.])|[^a-z]).*[-|‐-―−].*[-|‐-―−])/i.test(text) && !/[a-z]{4}/i.test(text))
  );
}

/** The parts of a row between its wide gaps. */
function splitAtGaps(row: Row): Row[] {
  const parts: Row[] = [];
  let previous: PdfGlyph | null = null;
  for (const glyph of row) {
    if (!isVisible(glyph)) {
      parts.at(-1)?.push(glyph);
      continue;
    }
    if (previous && gapBetween(previous, glyph) < gutter) parts.at(-1)!.push(glyph);
    else parts.push([glyph]);
    previous = glyph;
  }
  return parts;
}

function looksLikeString(row: Row): boolean {
  const text = row.map((glyph) => glyph.text.trim()).join('');
  const lines = text.match(/[-|‐-―−]/g)?.length ?? 0;
  const signs = text.match(/[-|‐-―−\dhpbrx/\\~()<>:*]/gi)?.length ?? 0;
  return lines >= 2 && (signs >= text.length / 2 || /^[A-G][#♯b♭]?\d?\|/i.test(text));
}

// Laying out one block

function layOutBlock(block: Row[]): { lines: string[]; problem?: string } {
  if (block.length === 0) return { lines: [''] };
  if (!looksLikeString(block[0])) return { lines: block.map((row) => inOrder(row).trimEnd()) };

  const cell = findCell(block);
  const rows = block.map((row) => splitRow(row, cell));
  const grid = onGrid(rows, cell);
  if (grid) return { lines: join(rows, grid, cell) };

  const spacing = findSpacing(rows);
  const counted = rows.map(({ core }) => inOrder(core, spacing));
  const isString = findStrings(rows);
  const columns = counted.map((text) => [...text].map((text, place) => ({ text, place })).filter(isVisible));
  const markersIn = (placed: Placed[][]) =>
    rows.flatMap(({ isOpen }, i) => (isString[i] ? [findMarkers(placed[i], isOpen)] : []));
  const byCount = disagreements(markersIn(columns), 0);
  // Lining up by adding dashes gets no closer than half a dash.
  const places = rows.map(({ core }) => core.filter(isVisible).map(({ text, x }) => ({ text, place: x })));
  const byPlace = disagreements(markersIn(places), cell);
  const { cores, hasSplits } =
    byCount <= byPlace ? { cores: counted, hasSplits: false } : byPosition(rows, isString, cell);
  return {
    lines: join(rows, cores, usualSpace * rows[0].core[0].size, spacing),
    problem:
      Math.min(byCount, byPlace) > 0 || hasSplits
        ? 'The strings of this block could not be lined up exactly, so notes may be in the wrong place or chords split.'
        : undefined,
  };
}

function splitRow(row: Row, cell: number): StringRow {
  const first = row.findIndex(isStringSign);
  const last = row.findLastIndex(isStringSign);

  // "E2|" is a string called E2, but "E2--" is fret 2 on the E string.
  const before = row.slice(0, first + 1).map(({ text }) => text).join('');
  const name = /^\s*(?:[A-Ga-g][#♯b♭]?(?:\d(?=\s*\|))?|[1-8][:.)]?(?=\s*\|))/.exec(before)?.[0] ?? '';
  const opening = row.slice(name.length, first).filter(isVisible);
  const start = opening.length > 0 && opening.every(isMark) ? row.indexOf(opening[0]) : first;

  let end = last + 1;
  if (isDash(row[last])) {
    while (end < row.length && isVisible(row[end]) && areTouching(row[end - 1], row[end], cell)) end++;
    if (!row.slice(last + 1, end).every(isMark)) end = last + 1;
  }
  const core = row.slice(start, end);
  const lastBar = core.findLastIndex(isBar);
  const rest = core.slice(lastBar + 1).filter(isVisible);
  return {
    label: row.slice(0, start),
    core,
    tail: row.slice(end),
    shape: `${name ? 'name' : ''}${isBar(row[start]) ? '|' : ''}`,
    isOpen:
      rest.length > 0 &&
      (lastBar < 0 ||
        areTouching(core[lastBar], rest[0], cell) ||
        rest.some((glyph, i) => isDash(glyph) && (i === 0 || isDash(rest[i - 1])))),
  };
}

/** Tells the strings from rows like "PM----|", which do not start like most of the block and have no notes. */
function findStrings(rows: StringRow[]): boolean[] {
  const counts = new Map<string, number>();
  for (const { shape } of rows) counts.set(shape, (counts.get(shape) ?? 0) + 1);
  const most = Math.max(...counts.values());
  return rows.map(({ core, shape }) => {
    const visible = core.filter(isVisible);
    return (
      counts.get(shape) === most ||
      (visible.some(isFret) && visible.every((glyph) => isStringSign(glyph) || isMark(glyph)))
    );
  });
}

/** Puts names, strings and the text after them together, with all strings starting in the same column. */
function join(rows: StringRow[], cores: string[], space: number, spacing = 0): string[] {
  const labels = rows.map(({ label, core }) => {
    const text = inOrder(label, spacing).trim();
    const last = label.findLast(isVisible);
    // A gap in front of the string is kept as one space, whatever its width.
    return last && core[0].x - last.x - last.width > (touching + spacing) * last.size + space * 0.5 ? `${text} ` : text;
  });
  const width = Math.max(...labels.map((label) => label.length));
  return rows.map(({ core, tail }, i) => {
    const end = core[core.length - 1];
    return `${labels[i].padStart(width)}${cores[i]}${inOrder([end, ...tail], spacing).slice(end.text.length)}`.trimEnd();
  });
}

/**
 * How far apart the letters of a block were set, as a share of the font size. It widens every gap, so it is the
 * smallest one: a block where any two characters touch has none.
 */
function findSpacing(rows: StringRow[]): number {
  const gaps = rows.flatMap(({ core }) => core.slice(1).map((glyph, i) => gapBetween(core[i], glyph)));
  return Math.max(0, gaps.reduce((least, gap) => Math.min(least, gap)));
}

/** A share of the font size. */
function gapBetween(previous: PdfGlyph, glyph: PdfGlyph): number {
  return (glyph.x - previous.x - previous.width) / previous.size;
}

/** Characters in their order, with spaces for the gaps between them beyond the usual `spacing`. */
function inOrder(row: Row, spacing = 0): string {
  let text = '';
  for (const [i, glyph] of row.entries()) {
    const previous = row[i - 1];
    if (previous) {
      const gap = gapBetween(previous, glyph) - spacing;
      if (gap > touching) text += ' '.repeat(Math.min(50, Math.max(1, Math.round(gap / (usualSpace + spacing)))));
    }
    text += glyph.text;
  }
  return text;
}

/** The distance between neighbouring characters, taken from pairs of dashes where there are any. */
function findCell(rows: Row[]): number {
  const steps: number[] = [];
  const dashSteps: number[] = [];
  for (const row of rows) {
    const visible = row.slice(row.findIndex(isStringSign), row.findLastIndex(isStringSign) + 1).filter(isVisible);
    for (let i = 1; i < visible.length; i++) {
      const step = visible[i].x - visible[i - 1].x;
      steps.push(step);
      if (isDash(visible[i]) && isDash(visible[i - 1])) dashSteps.push(step);
    }
  }
  const sorted = (dashSteps.length ? dashSteps : steps).sort((a, b) => a - b);
  const { size } = rows[0].find(isStringSign)!;
  return Math.max(sorted[sorted.length >> 1] ?? 0, size * 0.1);
}

/** The strings on an even grid, or null when a character stands between two columns. */
function onGrid(rows: StringRow[], cell: number): string[] | null {
  // Some programs place the left edges on the grid and some the middles.
  for (const share of [0, 0.5]) {
    const places = rows.map(({ core }) =>
      core.filter(isVisible).map((glyph) => ({ glyph, x: glyph.x + glyph.width * share })),
    );
    const all = places.flat().filter(({ glyph }) => isStringSign(glyph));
    const origin = all.reduce((least, { x }) => Math.min(least, x), Infinity);
    const exact = refineCell(all.map(({ x }) => x - origin), cell);
    // A fret in front of the first dash can stand left of all string signs.
    const start = places.reduce((least, [{ x }]) => Math.min(least, Math.round((x - origin) / exact)), 0);
    const cores = places.map((row) => {
      let text = '';
      for (const { glyph, x } of row) {
        const place = (x - origin) / exact - start;
        const column = Math.round(place);
        if (Math.abs(place - column) > 0.25 || column < text.length || column > maxColumns) return null;
        text = text.padEnd(column) + glyph.text;
      }
      return text;
    });
    if (cores.every((core) => core !== null)) return cores;
  }
  return null;
}

/** Small errors in the cell add up along a line, so it is measured over longer and longer stretches. */
function refineCell(offsets: number[], cell: number): number {
  let exact = cell;
  for (let reach = 8; reach <= maxColumns; reach *= 2) {
    const furthest = offsets.reduce((most, x) => (x > most && x <= reach * exact ? x : most), 0);
    const columns = Math.round(furthest / exact);
    if (columns > 0) exact = furthest / columns;
  }
  return exact;
}

/** Puts characters in the column of their place, where a digit is wider than the cell of a dash. */
function byPosition(
  rows: StringRow[],
  isString: boolean[],
  cell: number,
): { cores: string[]; hasSplits: boolean } {
  const origin = rows.reduce((least, { core }) => Math.min(least, core[0].x), Infinity);
  const toColumn = (x: number) => Math.min(maxColumns, Math.round((x - origin) / cell));

  // The same bar line can be a little apart on two strings, but has to end up in one column.
  const bars = rows.filter((_, i) => isString[i]).map(({ core }) => core.filter(isBar).map(({ x }) => x));
  const shared = bars.every(({ length }) => length === bars[0].length)
    ? bars[0].map((_, n) => toColumn(bars.reduce((sum, row) => sum + row[n], 0) / bars.length))
    : null;

  const notes: { x: number; column: number }[] = [];
  const cores = rows.map(({ core }, i) => {
    let text = '';
    let barCount = 0;
    let wordHasNote = false;
    let previous: PdfGlyph | null = null;
    for (const glyph of core.filter(isVisible)) {
      const column = (isString[i] && isBar(glyph) ? shared?.[barCount++] : undefined) ?? toColumn(glyph.x);
      const touches = previous !== null && areTouching(previous, glyph, cell);
      // "7b9" and "12" stay together. The space they take up beyond one cell each is filled after them.
      const isInWord = touches && previous !== null && !isStringSign(previous) && !isStringSign(glyph);
      if (!isInWord) {
        text = text.padEnd(column, touches ? '-' : ' ');
        wordHasNote = false;
      }
      if (isString[i] && isFret(glyph) && !wordHasNote) {
        notes.push({ x: glyph.x, column: text.length });
        wordHasNote = true;
      }
      if (isBar(glyph) && text.length > column && text.endsWith('-')) text = text.slice(0, -1);
      // A dash that falls under the end of a wide character has nothing to add.
      if (!isDash(glyph) || column >= text.length) text += glyph.text;
      previous = glyph;
    }
    return text;
  });

  notes.sort((a, b) => a.x - b.x);
  const hasSplits = notes.some(
    ({ x, column }, i) => i > 0 && column !== notes[i - 1].column && x - notes[i - 1].x < 0.99 * cell,
  );
  return { cores, hasSplits };
}

/** Whether nothing was left out between two neighbours, also where narrow characters stand on a wide grid. */
function areTouching(previous: PdfGlyph, glyph: PdfGlyph, cell: number): boolean {
  const gap = glyph.x - previous.x - previous.width;
  return gap <= Math.max(touching * glyph.size, cell - previous.width / 2);
}

/**
 * Where the bar lines of a string are, and where it ends when no bar line closes it, each as a first and last place.
 * A fret at the end has both, so that "12" can end together with "3" and with a dash.
 */
function findMarkers(row: Placed[], isOpen: boolean): [number, number][] {
  const bars = row.filter(isBar).map(({ place }): [number, number] => [place, place]);
  if (!isOpen) return bars;
  const rest = row.slice(row.findLastIndex(isBar) + 1);
  const last = rest[rest.length - 1];
  const fret = rest[rest.findLastIndex(isStringSign) + 1] ?? last;
  return [...bars, [fret.place, last.place]];
}

/** How many strings have other bar lines, or another end, than the string above them. */
function disagreements(markers: [number, number][][], tolerance: number): number {
  return markers.filter((row, i) => {
    if (i === 0) return false;
    const above = markers[i - 1];
    return (
      row.length !== above.length ||
      row.some(([from, to], n) => Math.min(Math.abs(from - above[n][0]), Math.abs(to - above[n][1])) > tolerance)
    );
  }).length;
}

function isVisible({ text }: Pick<PdfGlyph, 'text'>): boolean {
  return text !== ' ';
}

function isBar({ text }: Pick<PdfGlyph, 'text'>): boolean {
  return text === '|';
}

function isDash({ text }: Pick<PdfGlyph, 'text'>): boolean {
  return /^[-‐-―−]$/.test(text);
}

function isStringSign(glyph: Pick<PdfGlyph, 'text'>): boolean {
  return isBar(glyph) || isDash(glyph);
}

function isFret({ text }: PdfGlyph): boolean {
  return /^[\dx]$/i.test(text);
}

/** A fret or a sign for how it is played. */
function isMark({ text }: PdfGlyph): boolean {
  return /^[\dhpbrx/\\~()<>:*]$/i.test(text);
}
