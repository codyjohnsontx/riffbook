/**
 * Rebuilds lines of text from the characters of PDF pages.
 *
 * A tab only means something while its columns line up, so the lines of a tab block are laid out together:
 * - Characters that stand on an even grid, as with a fixed-width font, go to the column of their place.
 * - Other blocks, as with a proportional font, are laid out either by counting characters or by place,
 *   whichever makes the bar lines of the strings agree. If neither does, that is reported.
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
  /** Everything before the first dash or bar line, usually the name of the string. */
  label: Row;
  /** From the first to the last dash or bar line. */
  core: Row;
  tail: Row;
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

    const { parts, hasColumns } = splitColumns(toRows(glyphs));
    if (hasColumns) {
      report(`Page ${number} looks like it has two columns. The left one was read first.`);
    }
    if (parts.length === 0) {
      add('');
      report(`There is no text on page ${number}.`);
    }
    for (const [i, rows] of parts.entries()) {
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
function splitColumns(rows: Row[]): { parts: Row[][]; hasColumns: boolean } {
  const starts = rows.map(secondStringStart).filter((x) => x !== null);
  if (starts.length < minColumnRows) return { parts: rows.length ? [rows] : [], hasColumns: false };

  const middle = starts.sort((a, b) => a - b)[starts.length >> 1];
  const parts: Row[][] = [];
  let left: Row[] = [];
  let right: Row[] = [];
  const closeBand = () => {
    parts.push(...[left, right].filter((part) => part.length > 0));
    left = [];
    right = [];
  };
  for (const row of rows) {
    const visible = row.filter(isVisible);
    const cut = middle - visible[0].size / 2;
    const before = visible.filter(({ x }) => x < cut);
    const after = visible.filter(({ x }) => x >= cut);
    const last = before.at(-1);
    if (last && last.x + last.width > cut - (after.length ? last.size / 2 : 0)) {
      // A heading that runs across both columns.
      closeBand();
      parts.push([row]);
      continue;
    }
    if (before.length) left.push(row.filter(({ x }) => x < cut));
    if (after.length) right.push(row.filter(({ x }) => x >= cut));
  }
  closeBand();
  return { parts, hasColumns: true };
}

/** Where a second named string starts in a row that has two of them side by side, or null. */
function secondStringStart(row: Row): number | null {
  const visible = row.filter(isVisible);
  let start = 0;
  for (let i = 1; i <= visible.length; i++) {
    const previous = visible[i - 1];
    if (i < visible.length && visible[i].x - previous.x - previous.width < gutter * previous.size) continue;
    const part = visible.slice(start, i).map(({ text }) => text).join('');
    if (!/^(?:[A-Ga-g][#♯b♭]?\d?|[1-8])[|:]?[-|‐-―−].*[-|‐-―−]/.test(part)) return null;
    if (start > 0) return visible[start].x;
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

  const rows = block.map(splitRow);
  const cell = findCell(rows);
  const grid = onGrid(rows, cell);
  if (grid) return { lines: join(rows, grid, cell) };

  const counted = rows.map(({ core }) => inOrder(core));
  const byCount = disagreements(counted.map(barColumns), 0);
  // Lining up by adding dashes gets no closer than half a dash.
  const byPlace = disagreements(rows.map(barPlaces), cell);
  const cores = byCount <= byPlace ? counted : byPosition(rows, cell);
  return {
    lines: join(rows, cores, usualSpace * rows[0].core[0].size),
    problem:
      Math.min(byCount, byPlace) > 0
        ? 'The strings of this block could not be lined up exactly, so notes may be in the wrong place or chords split.'
        : undefined,
  };
}

function splitRow(row: Row): StringRow {
  const first = row.findIndex(isStringSign);
  const last = row.findLastIndex(isStringSign);
  return { label: row.slice(0, first), core: row.slice(first, last + 1), tail: row.slice(last + 1) };
}

/** Puts names, strings and the text after them together, with all strings starting in the same column. */
function join(rows: StringRow[], cores: string[], space: number): string[] {
  const labels = rows.map(({ label, core }) => {
    const text = inOrder(label).trim();
    const last = label.findLast(isVisible);
    // A gap in front of the string is kept as one space, whatever its width.
    return last && core[0].x - last.x - last.width > touching * last.size + space * 0.5 ? `${text} ` : text;
  });
  const width = Math.max(...labels.map((label) => label.length));
  return rows.map(({ core, tail }, i) => {
    const end = core[core.length - 1];
    return `${labels[i].padStart(width)}${cores[i]}${inOrder([end, ...tail]).slice(end.text.length)}`.trimEnd();
  });
}

/** Characters in their order, with spaces for the gaps between them. */
function inOrder(row: Row): string {
  let text = '';
  for (const [i, glyph] of row.entries()) {
    const previous = row[i - 1];
    if (previous) {
      const gap = (glyph.x - previous.x - previous.width) / previous.size;
      if (gap > touching) text += ' '.repeat(Math.min(50, Math.max(1, Math.round(gap / usualSpace))));
    }
    text += glyph.text;
  }
  return text;
}

/** The distance between neighbouring characters, taken from pairs of dashes where there are any. */
function findCell(rows: StringRow[]): number {
  const steps: number[] = [];
  const dashSteps: number[] = [];
  for (const { core } of rows) {
    const visible = core.filter(isVisible);
    for (let i = 1; i < visible.length; i++) {
      const step = visible[i].x - visible[i - 1].x;
      steps.push(step);
      if (isDash(visible[i]) && isDash(visible[i - 1])) dashSteps.push(step);
    }
  }
  const sorted = (dashSteps.length ? dashSteps : steps).sort((a, b) => a - b);
  const { size } = rows[0].core[0];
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
    const cores = places.map((row) => {
      let text = '';
      for (const { glyph, x } of row) {
        const place = (x - origin) / exact;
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
function byPosition(rows: StringRow[], cell: number): string[] {
  const origin = rows.reduce((least, { core }) => Math.min(least, core[0].x), Infinity);
  const toColumn = (x: number) => Math.min(maxColumns, Math.round((x - origin) / cell));

  // The same bar line can be a little apart on two strings, but has to end up in one column.
  const bars = rows.map(({ core }) => core.filter(isBar).map(({ x }) => x));
  const shared = bars.every(({ length }) => length === bars[0].length)
    ? bars[0].map((_, n) => toColumn(bars.reduce((sum, row) => sum + row[n], 0) / bars.length))
    : null;

  return rows.map(({ core }) => {
    let text = '';
    let barCount = 0;
    let previous: PdfGlyph | null = null;
    for (const glyph of core.filter(isVisible)) {
      const column = (isBar(glyph) && shared?.[barCount++]) || toColumn(glyph.x);
      const gap = previous ? glyph.x - previous.x - previous.width : Infinity;
      const touches = previous !== null && gap <= Math.max(touching * glyph.size, cell - previous.width / 2);
      // "7b9" and "12" stay together. The space they take up beyond one cell each is filled after them.
      const isInWord = touches && previous !== null && !isStringSign(previous) && !isStringSign(glyph);
      if (!isInWord) text = text.padEnd(column, touches ? '-' : ' ');
      if (isBar(glyph) && text.length > column && text.endsWith('-')) text = text.slice(0, -1);
      // A dash that falls under the end of a wide character has nothing to add.
      if (!isDash(glyph) || column >= text.length) text += glyph.text;
      previous = glyph;
    }
    return text;
  });
}

/** Where the bar lines of a string are, or else where it ends. */
function barPlaces({ core }: StringRow): number[] {
  const bars = core.filter(isBar).map(({ x }) => x);
  const last = core[core.length - 1];
  return bars.length ? bars : [last.x + last.width];
}

function barColumns(text: string): number[] {
  const bars = [...text].flatMap((character, i) => (character === '|' ? [i] : []));
  return bars.length ? bars : [text.length];
}

/** How many strings have other bar lines than the string above them. */
function disagreements(places: number[][], tolerance: number): number {
  return places.filter((row, i) => {
    if (i === 0) return false;
    const above = places[i - 1];
    return row.length !== above.length || row.some((place, n) => Math.abs(place - above[n]) > tolerance);
  }).length;
}

function isVisible({ text }: PdfGlyph): boolean {
  return text !== ' ';
}

function isBar({ text }: PdfGlyph): boolean {
  return text === '|';
}

function isDash({ text }: PdfGlyph): boolean {
  return /^[-‐-―−]$/.test(text);
}

function isStringSign(glyph: PdfGlyph): boolean {
  return isBar(glyph) || isDash(glyph);
}
