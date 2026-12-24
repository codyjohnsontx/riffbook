/**
 * Reads plain-text (ASCII) tablature into alphaTex.
 *
 * The input is untrusted, so every pass over it is linear, its size is capped, and none of its text is
 * copied into the alphaTex. Anything that is not understood ends up in `issues` with its position.
 */

export const maxTextTabLength = 200_000;

export type TextTabIssueKind =
  /** Text that is not part of a tab, such as a title, lyrics or chord names, or that may not be. */
  | 'text'
  /** String lines that do not form a block that can be read, or whose columns do not line up. */
  | 'block'
  /** A fret number that is unclear or out of range. No note was written for it. */
  | 'fret'
  /** A technique mark that could not be applied, or only in part. */
  | 'mark'
  /** A character inside a string line that has no meaning here. */
  | 'symbol'
  /** String labels that disagree with the tuning used for the tab, or a tuning that had to be guessed. */
  | 'tuning'
  /** A bar line that the other strings do not have, or a bar that had to be split. */
  | 'bar';

export interface TextTabIssue {
  kind: TextTabIssueKind;
  /** 1-based line in the input. */
  line: number;
  /** 1-based column in that line. A tab character counts as one column. */
  column: number;
  /** The text this is about, shortened if it is long. Text after a string line is given in full. */
  text: string;
  message: string;
}

export type TextTabResult =
  | {
      status: 'ok';
      alphaTex: string;
      /** Open strings from the top line down, for example `E4`. */
      tuning: string[];
      barCount: number;
      noteCount: number;
      issues: TextTabIssue[];
    }
  | { status: 'no-tab'; issues: TextTabIssue[] }
  | { status: 'too-long'; maxLength: number };

const minStrings = 4;
const maxStrings = 8;
const maxFret = 30;
/** alphaTab bends reach at most three whole steps. */
const maxBendSemitones = 6;
/** alphaTab looks this many bars ahead for the note that a hammer-on, pull-off or slide leads to. */
const maxBarsToTarget = 3;
/** alphaTab's largest time signature numerator, so the most units one bar can hold. */
const maxUnitsPerBar = 32;
const splitBarBeats = 16;
/** The most semitones that labels are taken to be below a standard tuning. */
const maxLowering = 8;

/** Tunings from the top line down. The first one for a string count is used when there are no labels. */
const knownTunings = [
  'G2 D2 A1 E1', // bass
  'A4 E4 C4 G4', // ukulele
  'E4 B3 G3 D3', // baritone ukulele
  'E5 A4 D4 G3', // mandolin
  'G2 D2 A1 E1 B0', // 5-string bass
  'D4 B3 G3 D3 G4', // 5-string banjo
  'E4 B3 G3 D3 A2 E2',
  'E4 B3 G3 D3 A2 E2 B1',
  'E4 B3 G3 D3 A2 E2 B1 F#1',
].map((tuning) => tuning.split(' '));

interface Label {
  /** 0 (C) to 11 (B). */
  pitchClass: number;
  name: string;
  octave: number | null;
}

interface StringLine {
  /** 0-based line number. */
  line: number;
  source: string;
  label: Label | null;
  /** The string number in front of a leading bar line, as in "1|---|" or "1 |---|", or null. */
  number: number | null;
  /** Characters taken by the label and the space after it. */
  labelWidth: number;
  /** Where the body starts in the source, with tab characters expanded. */
  startPosition: number;
  /** The part after the label, with tab characters expanded. */
  body: string;
  /** Source column (0-based) of each body character. */
  columnOf: (index: number) => number;
  /** Label and opening bar line, used to tell a system from other lines right next to it. */
  shape: string;
  hasNotes: boolean;
  /** Where text after the string line starts in `source`, or -1. */
  tailStart: number;
}

type System = StringLine[];

interface Note {
  /** 1 is the top line. */
  string: number;
  fret: number | 'x';
  column: number;
  width: number;
  /** Source bar within its system. */
  bar: number;
  /** Bar in the written alphaTex. */
  outputBar: number;
  bend: string | null;
  released: boolean;
  vibrato: boolean;
  slideIn: 'sib' | 'sia' | null;
  slideOut: 'sou' | 'sod' | null;
  hammer: Connection | null;
  slide: Connection | null;
}

interface Connection {
  target: Note | null;
  mark: Position;
}

interface Position {
  line: StringLine;
  index: number;
  text: string;
}

/** One string's share of a bar: characters `start` to `end`, with column 0 of the bar at `origin`. */
interface Segment {
  start: number;
  end: number;
  origin: number;
}

interface Bar {
  segments: Segment[];
  notes: Note[];
}

interface Beat {
  column: number;
  width: number;
  notes: Note[];
}

export function readTextTab(text: string): TextTabResult {
  if (text.length > maxTextTabLength) {
    return { status: 'too-long', maxLength: maxTextTabLength };
  }

  const issues: TextTabIssue[] = [];
  const systems = chooseStringCount(findSystems(text, issues), issues);
  const tuning = chooseTuning(systems, issues);

  const writer = new BarWriter(issues);
  for (const system of systems) {
    readSystem(system, writer, issues);
  }

  issues.sort((a, b) => a.line - b.line || a.column - b.column);
  if (writer.noteCount === 0) {
    return { status: 'no-tab', issues };
  }
  return {
    status: 'ok',
    alphaTex: `\\tuning (${tuning.join(' ')})\n${writer.finish()}\n`,
    tuning,
    barCount: writer.barCount,
    noteCount: writer.noteCount,
    issues,
  };
}

// Finding the string lines

function findSystems(text: string, issues: TextTabIssue[]): System[] {
  const systems: System[] = [];
  let group: StringLine[] = [];

  const closeGroup = () => {
    for (const block of splitGroup(group, issues)) {
      if (block.length >= minStrings && block.length <= maxStrings) {
        systems.push(alignBodies(block, issues));
      } else {
        const found = block.length === 1 ? '1 string line' : `${block.length} string lines`;
        reportLines(block, issues, `Not read: found ${found} together, a tab needs ${minStrings} to ${maxStrings}.`);
      }
    }
    group = [];
  };

  text.split(/\r\n|\r|\n/).forEach((source, line) => {
    const stringLine = parseStringLine(source, line);
    if (stringLine) {
      group.push(stringLine);
      return;
    }
    closeGroup();
    const content = source.trim();
    if (content) {
      issues.push({
        kind: 'text',
        line: line + 1,
        column: source.length - source.trimStart().length + 1,
        text: shorten(content),
        message: 'Not a string line, so it was left out.',
      });
    }
  });
  closeGroup();
  return systems;
}

function parseStringLine(source: string, line: number): StringLine | null {
  const indent = source.length - source.trimStart().length;
  let bodyStart = indent;
  let label: Label | null = null;

  const labelMatch = /^([A-Ga-g])([#♯b♭]?)(\d?)(\s*)/.exec(source.slice(bodyStart, bodyStart + 40));
  if (labelMatch) {
    const [whole, letter, accidental, digit, space] = labelMatch;
    const next = source[bodyStart + whole.length] ?? '';
    // "E2|" is a string called E2, but "E2--" is fret 2 on the E string.
    const isOctave = digit !== '' && next === '|';
    const labelLength = isOctave || !digit ? whole.length : whole.length - space.length - 1;
    if (digit || /[-|\dxX\\/(‐-―−]/.test(next)) {
      label = toLabel(letter, accidental, isOctave ? Number(digit) : null);
      bodyStart += labelLength;
    }
  }

  const fullBody = source.slice(bodyStart).replace(/[‐-―−]/g, '-');
  if (!/^[-|\dxX\\/(<:]/.test(fullBody)) {
    return null;
  }

  const numberMatch = label ? null : /^([1-8])[:.)]?\s*(?=\|)/.exec(fullBody);
  const number = numberMatch && Number(numberMatch[1]);
  const bodyLength = findBodyLength(fullBody, numberMatch?.[0].length ?? 0);
  const body = fullBody.slice(0, bodyLength);
  const tail = fullBody.slice(bodyLength);
  const barred = body.startsWith('|') || number !== null;
  if (!looksLikeString(body, barred, barred || label !== null)) {
    return null;
  }

  return {
    line,
    source,
    label,
    number,
    labelWidth: bodyStart - indent,
    ...expandTabs(source, body, bodyStart),
    shape: `${label ? 'label' : ''}${barred ? '|' : ''}`,
    hasNotes: /[\dxX]/.test(body),
    tailStart: tail.trim() ? bodyStart + bodyLength + (tail.length - tail.trimStart().length) : -1,
  };
}

/** Where the string ends and words after it ("x2", "repeat 2-3 times") begin. */
function findBodyLength(text: string, contentStart: number): number {
  const lastDash = text.lastIndexOf('-');
  const afterBar = text.lastIndexOf('|') + 1;
  if (afterBar > lastDash) return afterBar;

  const isClosed = /[^|\s]/.test(text.slice(contentStart, Math.max(contentStart, afterBar - 1)));
  let end = isClosed ? afterBar : -1;
  for (const { 0: word, index } of text.slice(afterBar).matchAll(/\S+/g)) {
    if (isStringPiece(word)) end = afterBar + index + word.length;
  }
  if (end >= 0) {
    const rest = text.slice(end);
    const onlyStringSigns = !/[^-\s\dhpbrx/\\~()<>:*]/i.test(rest);
    const hasStringDashes = /^\s*-|^\S+-/.test(rest) || rest.indexOf('-') !== rest.lastIndexOf('-');
    if (!onlyStringSigns || !hasStringDashes) return end;
  }
  const space = text.slice(lastDash + 1).search(/\s/);
  return space < 0 ? text.length : lastDash + 1 + space;
}

/** Whether a piece without spaces is clearly part of a string. "2-3", "palm-mute" and "-->" are not. */
function isStringPiece(piece: string): boolean {
  if (/^[<>-]{1,3}$/.test(piece) || /^[("'[*]*(?!xx)[a-z]{2}/i.test(piece)) return false;
  return piece.includes('--') || (piece.startsWith('-') && piece.lastIndexOf('-') > 0);
}

function looksLikeString(body: string, barred: boolean, marked: boolean): boolean {
  let dashes = 0;
  let known = 0;
  let visible = 0;
  let letters = 0;
  for (const character of body) {
    if (/\s/.test(character)) {
      letters = 0;
      continue;
    }
    visible++;
    if (character === '-') dashes++;
    if (/[-|\dhpbrxHPBRX/\\~()<>:*]/.test(character)) known++;
    letters = /[a-z]/i.test(character) && !/x/i.test(character) ? letters + 1 : 0;
    // "---- Chorus ----" is a heading.
    if (!marked && letters >= 4) return false;
  }
  // "|5h7p5|" has no room for a dash.
  if (dashes === 0) return barred && known === visible && /\d/.test(body);
  return dashes >= (marked ? 1 : 3) && known >= visible * 0.6;
}

function expandTabs(
  source: string,
  body: string,
  bodyStart: number,
): Pick<StringLine, 'body' | 'columnOf' | 'startPosition'> {
  let position = 0;
  for (let i = 0; i < bodyStart; i++) {
    position = source[i] === '\t' ? position + 8 - (position % 8) : position + 1;
  }
  const startPosition = position;
  if (!body.includes('\t')) {
    return { body, columnOf: (index) => bodyStart + index, startPosition };
  }
  const characters: string[] = [];
  const columns: number[] = [];
  for (let i = 0; i < body.length; i++) {
    const width = body[i] === '\t' ? 8 - (position % 8) : 1;
    for (let n = 0; n < width; n++) {
      characters.push(body[i] === '\t' ? ' ' : body[i]);
      columns.push(bodyStart + i);
    }
    position += width;
  }
  return {
    body: characters.join(''),
    columnOf: (index) => columns[index] ?? bodyStart + body.length,
    startPosition,
  };
}

/** Makes the same index in every body of a system the same place in the tab. */
function alignBodies(system: System, issues: TextTabIssue[]): System {
  if (system.every(({ number }, i) => number === i + 1) || isNumberedUpwards(system)) {
    return system.map((line) => shiftBody(line, -line.body.indexOf('|')));
  }
  const first = smallest(system.map(({ startPosition }) => startPosition));
  if (
    system.some(({ body }) => body.startsWith('|')) ||
    system.every(({ labelWidth }) => labelWidth === system[0].labelWidth) ||
    system.every(({ startPosition }) => startPosition === first)
  ) {
    return system;
  }

  // Either the bodies or the source columns line up. The first bar lines, or else the ends, show which.
  const ends = system.map(({ body }) => (body.includes('|') ? body.indexOf('|') : body.trimEnd().length));
  const inBody = mostEqual(ends);
  const inSource = mostEqual(ends.map((end, i) => end + system[i].startPosition));
  if (inBody === inSource || Math.max(inBody, inSource) * 2 <= system.length) {
    reportLines(system.slice(0, 1), issues, 'The strings of this block do not line up, so chords may be split.');
  }
  if (inBody > inSource) return system;
  return system.map((line) => shiftBody(line, line.startPosition - first));
}

/** How many times the most common value occurs. */
function mostEqual(values: number[]): number {
  return Math.max(...values.map((value) => values.filter((other) => other === value).length));
}

/** Whether the strings are numbered with 1 on the bottom line. */
function isNumberedUpwards(system: System): boolean {
  return system.every(({ number }, i) => number === system.length - i);
}

function shiftBody(line: StringLine, by: number): StringLine {
  return {
    ...line,
    body: by < 0 ? line.body.slice(-by) : ' '.repeat(by) + line.body,
    columnOf: (index) => line.columnOf(Math.max(0, index - by)),
  };
}

/** Splits string lines that touch each other into systems. */
function splitGroup(group: StringLine[], issues: TextTabIssue[]): StringLine[][] {
  if (group.length === 0) return [];
  if (group.length === 6) return [group];

  // A divider or a chord row right above a system looks like one more string, except for its shape.
  const runs: StringLine[][] = [];
  for (const line of group) {
    const run = runs.at(-1);
    if (run && run[0].shape === line.shape) run.push(line);
    else runs.push([line]);
  }
  if (runs.length > 1) {
    const main = runs.reduce((longest, run) => (run.length > longest.length ? run : longest));
    const othersAreEmpty = runs.every((run) => run === main || run.every((line) => !line.hasNotes));
    if (main.length >= 6 || (main.length >= minStrings && othersAreEmpty)) {
      return runs.flatMap((run) => splitRepeats(run, issues));
    }
  }
  return splitRepeats(group, issues);
}

function splitRepeats(group: StringLine[], issues: TextTabIssue[]): StringLine[][] {
  const names = group.map(({ label, number }) => label?.pitchClass ?? number);
  for (let size = minStrings; size <= maxStrings && size < group.length; size++) {
    const repeats =
      group.length % size === 0 &&
      names.every((name, i) => name !== null && (i < size || name === names[i - size]));
    if (repeats) return chunk(group, size);
  }
  const size = group.length <= maxStrings ? group.length : 6;
  if (group.length % size !== 0) return [group];

  const otherSizes = [4, 5, 6, 7, 8].filter((other) => other !== size && group.length % other === 0);
  if (otherSizes.length > 0 && !isOneSystem(group)) {
    const count = group.length / size;
    reportLines(
      group.slice(0, 1),
      issues,
      `It is not clear where a system ends in these ${group.length} lines, so the split was guessed. They were read as ${count} ${count === 1 ? 'system' : 'systems'} of ${size} strings.`,
    );
  }
  return chunk(group, size);
}

/** Whether string numbers or the labels of a standard tuning show that these lines belong together. */
function isOneSystem(group: StringLine[]): boolean {
  const standard = knownTunings.find(({ length }) => length === group.length);
  const labels = group.map(({ label }) => label);
  return group.length <= maxStrings && (group.every(({ number }) => number !== null) || (!!standard && !!loweredShifts(labels, standard)));
}

/** One staff has one string count, so the most common one is read and other blocks are reported. */
function chooseStringCount(systems: System[], issues: TextTabIssue[]): System[] {
  const counts = new Map<number, number>();
  for (const { length } of systems) {
    counts.set(length, (counts.get(length) ?? 0) + 1);
  }
  let strings = 0;
  for (const [length, count] of counts) {
    if (count > (counts.get(strings) ?? 0)) strings = length;
  }
  return systems.filter((system) => {
    if (system.length === strings) return true;
    reportLines(system, issues, `Not read: this block has ${system.length} strings and the tab has ${strings}.`);
    return false;
  });
}

function reportLines(lines: StringLine[], issues: TextTabIssue[], message: string) {
  for (const { line, source } of lines) {
    const text = source.trim();
    issues.push({
      kind: 'block',
      line: line + 1,
      column: source.length - source.trimStart().length + 1,
      text: shorten(text),
      message,
    });
  }
}

// Tuning

function toLabel(letter: string, accidental: string, octave: number | null): Label {
  const upper = letter.toUpperCase();
  const shift = accidental === '' ? 0 : /[#♯]/.test(accidental) ? 1 : -1;
  return {
    pitchClass: (naturalPitch(upper) + shift + 12) % 12,
    name: upper + ['b', '', '#'][shift + 1],
    octave,
  };
}

function naturalPitch(letter: string): number {
  return [9, 11, 0, 2, 4, 5, 7]['ABCDEFG'.indexOf(letter)];
}

function pitchOf(name: string): number {
  const sharp = name.includes('#') ? 1 : 0;
  return naturalPitch(name[0]) + sharp + 12 * Number(name.at(-1));
}

function chooseTuning(systems: System[], issues: TextTabIssue[]): string[] {
  if (systems.length === 0) return [];

  const strings = systems[0].length;
  const labelled = systems.find((system) => system.some(({ label }) => label));
  const candidates = knownTunings.filter(({ length }) => length === strings);
  const labels = labelled?.map(({ label }) => label) ?? candidates[0].map(() => null);

  const reportTuning = ([{ line, source, number }]: System, message: string) =>
    issues.push({
      kind: 'tuning',
      line: line + 1,
      column: source.length - source.trimStart().length + 1,
      text: number === null ? labels.map((label) => label?.name ?? '?').join(' ') : String(number),
      message,
    });

  const upsideDown =
    systems.find(isNumberedUpwards) ??
    (strings === 6 && [4, 9, 2, 7, 11, 4].every((pitchClass, i) => labels[i]?.pitchClass === pitchClass) ? labelled : undefined);
  if (upsideDown) {
    reportTuning(
      upsideDown,
      'This tab looks upside down, with the lowest string on top. It was read top line first, so pitches may be wrong.',
    );
  }

  const exact = candidates.find((tuning) => tuning.every((name, i) => labels[i]?.pitchClass === pitchOf(name) % 12));
  const lowered = exact ? null : loweredShifts(labels, candidates[0]);
  const base =
    exact ??
    (lowered
      ? candidates[0]
      : candidates.reduce((best, tuning) => (distance(labels, tuning) < distance(labels, best) ? tuning : best)));
  const shifts = lowered ?? nearestShifts(labels, base);
  const tuning = labels.map((label, i) => {
    if (!label) return base[i];
    if (label.octave !== null) return `${label.name}${label.octave}`;
    // Cb and B# belong to the octave next door.
    const written = naturalPitch(label.name[0]) + (label.name.endsWith('#') ? 1 : label.name.endsWith('b') ? -1 : 0);
    return `${label.name}${(pitchOf(base[i]) + shifts[i] - written) / 12}`;
  });

  const isGuess =
    !exact &&
    !lowered &&
    labels.some((label) => label?.octave === null) &&
    (candidates.length > 1 || shifts.some((shift) => Math.abs(shift) > 4));
  if (labelled && isGuess && !upsideDown) {
    reportTuning(labelled, `This tuning is not a known one. The octaves were guessed: ${tuning.join(' ')}.`);
  }

  for (const system of systems) {
    for (const [i, { label, line, source }] of system.entries()) {
      const used = labelled?.[i].label;
      if (label && used && !sameString(label, used)) {
        issues.push({
          kind: 'tuning',
          line: line + 1,
          column: source.length - source.trimStart().length + 1,
          text: label.name + (label.octave ?? ''),
          message: `This string is labelled differently earlier in the tab, so it was read as ${used.name}${used.octave ?? ''}.`,
        });
      }
    }
  }
  return tuning;
}

/** Semitones from each usual string to the closest pitch with the name in the label. */
function nearestShifts(labels: (Label | null)[], tuning: string[]): number[] {
  return labels.map((label, i) => (label ? ((label.pitchClass - pitchOf(tuning[i]) + 126) % 12) - 6 : 0));
}

function distance(labels: (Label | null)[], tuning: string[]): number {
  return nearestShifts(labels, tuning).reduce((sum, shift) => sum + Math.abs(shift), 0);
}

/** Shifts for a standard tuning with all strings lowered alike, and the lowest string maybe further, or null. */
function loweredShifts(labels: (Label | null)[], standard: string[]): number[] | null {
  const down = labels.map((label, i) => (label ? (pitchOf(standard[i]) - label.pitchClass) % 12 : NaN));
  const all = down[0];
  const drop = (down[down.length - 1] - all + 12) % 12;
  const isLowered = all <= maxLowering && drop <= maxLowering && down.slice(0, -1).every((shift) => shift === all);
  return isLowered ? down.map((_, i) => -all - (i === down.length - 1 ? drop : 0)) : null;
}

function sameString(a: Label, b: Label): boolean {
  return a.pitchClass === b.pitchClass && (a.octave === null || b.octave === null || a.octave === b.octave);
}

// Reading one system

function readSystem(uncut: System, writer: BarWriter, issues: TextTabIssue[]) {
  const system = cutTails(uncut);
  const { bars, sharedBarLines } = findBars(system);
  system.forEach((line, i) => readString(line, i + 1, bars, sharedBarLines, issues));

  for (const line of system) {
    for (const { 0: text, index } of line.body.matchAll(/(?<![^|\s])(?:x\d+|\d+x)(?![^|\s])/gi)) {
      issues.push({
        kind: 'text',
        line: line.line + 1,
        column: line.columnOf(index) + 1,
        text: shorten(text),
        message: `"${shorten(text)}" was read as notes, but it may be a repeat mark.`,
      });
    }
    if (line.tailStart >= 0) {
      const text = line.source.slice(line.tailStart).trim();
      issues.push({
        kind: 'text',
        line: line.line + 1,
        column: line.tailStart + 1,
        text,
        message: `Not read: "${shorten(text)}" after the string line.`,
      });
    }
  }
  for (const bar of bars) {
    writer.addBar(bar, system[0]);
  }
  writer.endSystem();
}

/** Moves what does not look like music after the part that all strings have, such as "x2 |", to the tail. */
function cutTails(system: System): System {
  const segments = system.map(({ body }) => splitAtBarLines(body));
  const sharedBars = smallest(segments.map(({ length }) => length));
  const sharedEnd = smallest(system.map(({ body }) => contentEnd(body)));

  return system.map((line, i) => {
    const cut = findTail(line.body, segments[i], sharedBars, sharedEnd);
    return cut < 0 ? line : { ...line, body: line.body.slice(0, cut), tailStart: line.columnOf(cut) };
  });
}

/** Music after the shared part starts with "-" and has only string signs. Returns where anything else starts, or -1. */
function findTail(body: string, segments: Segment[], sharedBars: number, sharedEnd: number): number {
  const isMusic = (text: string) => /^-[-\s\dhpbrx/\\~()<>:*]*$/i.test(text);
  for (const [bar, { start, end }] of segments.entries()) {
    const text = body.slice(start, end);
    const first = start + text.search(/\S/);
    if (bar >= sharedBars && start >= sharedEnd && !isMusic(text.trim())) return first;
    // In "- 5 - 7 -" the frets stand apart from the dashes.
    if (/^\s*-\s/.test(text)) continue;
    for (const { 0: word, index } of text.matchAll(/\S+/g)) {
      const position = start + index;
      if (position > first && position >= sharedEnd && !isMusic(word)) return position;
    }
  }
  return -1;
}

function contentEnd(body: string): number {
  let end = body.length;
  while (end > 0 && /[|\s]/.test(body[end - 1])) end--;
  return end;
}

function findBars(system: System): { bars: Bar[]; sharedBarLines: Set<number> | null } {
  // When every string has the same number of bars they are matched in order, which also
  // reads a tab where one string is a character longer than the others.
  const perString = system.map(({ body }) => splitAtBarLines(body));
  if (perString.every(({ length }) => length === perString[0].length)) {
    const bars = perString[0].map((_, i) => ({ segments: perString.map((segments) => segments[i]), notes: [] }));
    return { bars, sharedBarLines: null };
  }

  // Otherwise a bar line counts where at least half of the strings that reach that column have it.
  const width = system.reduce((longest, { body }) => Math.max(longest, body.length), 0);
  const shared = new Set<number>();
  for (let column = 0; column < width; column++) {
    let reaching = 0;
    let bars = 0;
    for (const { body } of system) {
      if (column < body.length) reaching++;
      if (body[column] === '|') bars++;
    }
    if (bars > 0 && bars * 2 >= reaching) shared.add(column);
  }

  const cuts = system.map(({ body }) => numberStarts(body));
  const bars: Bar[] = [];
  let start = 0;
  let origin = 0;
  while (start < width) {
    while (shared.has(origin)) origin++;
    let end = origin;
    while (end < width && !shared.has(end)) end++;
    // A cut that would fall inside a fret number moves to the front of that number.
    const segments = cuts.map((cut) => ({ start: cut[start] ?? start, end: cut[end] ?? end, origin }));
    if (segments.some((segment, i) => /[^\s|]/.test(system[i].body.slice(segment.start, segment.end)))) {
      bars.push({ segments, notes: [] });
    }
    start = end;
    origin = end;
  }
  return { bars, sharedBarLines: shared };
}

function splitAtBarLines(body: string): Segment[] {
  const segments: Segment[] = [];
  let start = 0;
  while (start <= body.length) {
    const next = body.indexOf('|', start);
    const end = next < 0 ? body.length : next;
    if (body.slice(start, end).trim()) segments.push({ start, end, origin: start });
    start = end + 1;
  }
  return segments;
}

/** For each position, where the number around it starts, or the position itself. */
function numberStarts(body: string): number[] {
  const starts: number[] = [];
  for (let i = 0; i < body.length; i++) {
    starts.push(i > 0 && isDigit(body[i]) && isDigit(body[i - 1]) ? starts[i - 1] : i);
  }
  return starts;
}

function readString(
  line: StringLine,
  string: number,
  bars: Bar[],
  sharedBarLines: Set<number> | null,
  issues: TextTabIssue[],
) {
  const { body } = line;
  let last = null as Note | null;
  /** Just past the last note and the marks attached to it. */
  let lastEnd = -1;
  let hammer: Connection | null = null;
  let slide: { up: boolean; touchesNote: boolean; mark: Position } | null = null;

  const report = (kind: TextTabIssueKind, { index, text }: Position, message: string) =>
    issues.push({ kind, line: line.line + 1, column: line.columnOf(index) + 1, text: shorten(text), message });

  const addNote = (bar: number, index: number, width: number, fret: number | 'x') => {
    const note: Note = {
      string,
      fret,
      column: Math.max(0, index - bars[bar].segments[string - 1].origin),
      width,
      bar,
      outputBar: -1,
      bend: null,
      released: false,
      vibrato: false,
      slideIn: null,
      slideOut: null,
      hammer: null,
      slide: null,
    };
    if (hammer) {
      hammer.target = note;
      hammer = null;
    }
    if (slide) {
      const touchesOnlyThis = !slide.touchesNote && slide.mark.index + 1 === index;
      if (touchesOnlyThis) {
        note.slideIn = slide.up ? 'sib' : 'sia';
      } else if (last?.bar === bar) {
        last.slide = { target: note, mark: slide.mark };
      } else {
        report('mark', slide.mark, 'Left out: this slide has no note to start from in its bar.');
      }
      slide = null;
    }
    bars[bar].notes.push(note);
    last = note;
    lastEnd = index + width;
  };

  /** A slide still open at the end of a bar trails off from its note. */
  const closeSlide = () => {
    if (slide?.touchesNote && last) last.slideOut = slide.up ? 'sou' : 'sod';
    else if (slide) report('mark', slide.mark, 'Left out: this slide does not touch a note.');
    slide = null;
  };

  const readBend = (index: number): number => {
    let end = index + 1;
    const note = last;
    if (!note || note.fret === 'x' || note.bend) {
      report('mark', { line, index, text: 'b' }, 'Left out: there is no fretted note here to bend.');
      return end;
    }
    let semitones = 2;
    const target = /^(?:\((\d{1,2})\)|(\d{1,2})(?!\d))/.exec(body.slice(end, end + 5));
    if (target) {
      const asked = Number(target[1] ?? target[2]) - note.fret;
      if (asked >= 1 && asked <= maxBendSemitones) {
        semitones = asked;
        end += target[0].length;
      } else {
        // The number stays in place and is read as a note of its own.
        report(
          'mark',
          { line, index, text: `b${target[0]}` },
          `A bend from fret ${note.fret} cannot reach this fret. Written as a whole step bend, with the number read as a new note.`,
        );
      }
    }
    note.bend = `0 ${semitones * 2}`;
    return end;
  };

  const readRelease = (index: number): number => {
    let end = index + 1;
    if (!last?.bend || last.released) {
      report('mark', { line, index, text: 'r' }, 'Left out: there is no bend here to release.');
      return end;
    }
    last.released = true;
    last.bend += ' 0';
    const target = /^(?:\((\d{1,2})\)|(\d{1,2})(?!\d))/.exec(body.slice(end, end + 5));
    // "7b9r7" ends on the fret it started from. Any other number is a new note.
    if (target && Number(target[1] ?? target[2]) === last.fret) end += target[0].length;
    return end;
  };

  let i = 0;
  for (let bar = 0; bar < bars.length; bar++) {
    const segment = bars[bar].segments[string - 1];
    const end = Math.min(segment.end, body.length);
    // A bend target can reach past the end of its bar.
    i = Math.max(i, segment.start);
    while (i < end) {
      const index = i;
      const character = body[i].toLowerCase();
      const mark: Position = { line, index, text: body[i] };
      i++;

      if (character === '-' || /\s/.test(character)) continue;

      if (character === '|') {
        if (!sharedBarLines?.has(index)) report('bar', mark, 'Left out: the other strings have no bar line here.');
      } else if (isDigit(character)) {
        while (i < end && isDigit(body[i])) i++;
        const number = body.slice(index, i);
        if (number.length > 2 || (number.length === 2 && (number[0] === '0' || Number(number) > maxFret))) {
          report('fret', { ...mark, text: number }, `Not read: this is not one fret from 0 to ${maxFret}.`);
        } else {
          addNote(bar, index, number.length, Number(number));
        }
      } else if (character === 'x') {
        addNote(bar, index, 1, 'x');
      } else if (character === 'h' || character === 'p') {
        if (last && !hammer) {
          hammer = { target: null, mark };
          last.hammer = hammer;
          lastEnd = i;
        } else {
          report('mark', mark, 'Left out: there is no note for this to start from.');
        }
      } else if (character === '/' || character === '\\') {
        if (slide) {
          report('mark', mark, 'Left out: another slide is already open here.');
        } else {
          slide = { up: character === '/', touchesNote: last !== null && lastEnd === index, mark };
        }
      } else if (character === '~') {
        while (i < end && body[i] === '~') i++;
        if (last) {
          last.vibrato = true;
          lastEnd = i;
        } else {
          report('mark', { ...mark, text: body.slice(index, i) }, 'Left out: there is no note here for the vibrato.');
        }
      } else if (character === 'b') {
        i = readBend(index);
        lastEnd = i;
      } else if (character === 'r') {
        i = readRelease(index);
        lastEnd = i;
      } else {
        while (i < end && !/[-|\s\dhpbrx/\\~]/i.test(body[i])) i++;
        report('symbol', { ...mark, text: body.slice(index, i) }, 'Left out: this sign is not supported.');
      }
    }
    closeSlide();
  }
}

// Writing alphaTex

class BarWriter {
  noteCount = 0;
  barCount = 0;
  private readonly bars: string[] = [];
  private readonly issues: TextTabIssue[];
  /** Bars of the current system. Whether a slide or hammer-on reaches its target is only known at the end. */
  private pending: { beats: Beat[]; head: string; durations: string[] }[] = [];
  private timeSignature = '';

  constructor(issues: TextTabIssue[]) {
    this.issues = issues;
  }

  addBar({ notes, segments }: Bar, topLine: StringLine) {
    const width = segments.reduce((widest, { end, origin }) => Math.max(widest, end - origin), 0);
    const beats = toBeats(notes);
    if (beats.length <= maxUnitsPerBar) {
      this.addBeats(beats, width);
      return;
    }
    this.issues.push({
      kind: 'bar',
      line: topLine.line + 1,
      column: topLine.columnOf(segments[0].origin) + 1,
      text: '',
      message: `This bar has ${beats.length} notes in a row, so it was split into bars of ${splitBarBeats}.`,
    });
    const parts = chunk(beats, splitBarBeats);
    parts.forEach((part, i) => {
      const shift = i === 0 ? 0 : part[0].column;
      const end = parts[i + 1]?.[0].column ?? width;
      this.addBeats(
        part.map((beat) => ({ ...beat, column: beat.column - shift })),
        end - shift,
      );
    });
  }

  private addBeats(beats: Beat[], width: number) {
    const { rests, lengths } = beatLengths(beats, width);
    const units = rests + lengths.reduce((sum, length) => sum + length, 0);
    let head: string;
    let durations: string[] = [];
    if (beats.length === 0) {
      // A lone whole rest fills its bar whatever the time signature is.
      head = 'r.1';
    } else {
      const unit = [1, 2, 4, 8, 16].find((note) => units < note * 1.5) ?? 32;
      head = [...restLengths(rests).map((length) => `r.${toDuration(length, unit)}`)].join(' ');
      durations = lengths.map((length) => toDuration(length, unit));
      const timeSignature = toTimeSignature(units, unit);
      if (timeSignature !== this.timeSignature) {
        this.timeSignature = timeSignature;
        head = `\\ts ${timeSignature} ${head}`.trimEnd();
      }
    }
    for (const { notes } of beats) {
      for (const note of notes) note.outputBar = this.barCount;
      this.noteCount += notes.length;
    }
    this.barCount++;
    this.pending.push({ beats, head, durations });
  }

  /** Ends a system: drops marks that lead nowhere, then writes its bars. */
  endSystem() {
    for (const { beats, head, durations } of this.pending) {
      const written = beats.map(({ notes }, i) => {
        const texts = notes.map((note) => this.writeNote(note));
        return `${texts.length === 1 ? texts[0] : `(${texts.join(' ')})`}.${durations[i]}`;
      });
      this.bars.push([head, ...written].filter(Boolean).join(' '));
    }
    this.pending = [];
  }

  private writeNote(note: Note): string {
    const effects = [
      note.bend && `b (${note.bend})`,
      note.vibrato && 'v',
      note.slideIn,
      note.slideOut,
      this.reaches(note, note.hammer) && 'h',
      this.reaches(note, note.slide) && 'sl',
    ].filter(Boolean);
    return `${note.fret}.${note.string}${effects.length ? `{${effects.join(' ')}}` : ''}`;
  }

  private reaches(note: Note, connection: Connection | null): boolean {
    if (!connection) return false;
    const { target, mark } = connection;
    if (target && target.outputBar - note.outputBar <= maxBarsToTarget) return true;
    this.issues.push({
      kind: 'mark',
      line: mark.line.line + 1,
      column: mark.line.columnOf(mark.index) + 1,
      text: mark.text,
      message: 'Left out: there is no note close after this on the same string.',
    });
    return false;
  }

  finish(): string {
    return this.bars.join(' |\n');
  }
}

/** Groups the notes of a bar that start together. */
function toBeats(notes: Note[]): Beat[] {
  const beats: Beat[] = [];
  for (const note of [...notes].sort((a, b) => a.column - b.column || a.string - b.string)) {
    const beat = beats.at(-1);
    // In a chord with "10" and "9", the 9 may be written under the 0.
    const together =
      beat &&
      (note.column === beat.column ||
        (note.column === beat.column + 1 &&
          note.width === 1 &&
          beat.notes.some(({ column, width }) => column === beat.column && width === 2))) &&
      beat.notes.every(({ string }) => string !== note.string);
    if (together) {
      beat.notes.push(note);
      beat.width = Math.max(beat.width, note.width);
    } else {
      beats.push({ column: note.column, width: note.width, notes: [note] });
    }
  }
  for (const beat of beats) beat.notes.sort((a, b) => a.string - b.string);
  return beats;
}

/**
 * Turns column spacing into lengths, counted in units of the smallest gap in the bar.
 * Evenly spaced notes come out equal, and a note followed by twice the space is twice as long.
 */
function beatLengths(beats: Beat[], width: number): { rests: number; lengths: number[] } {
  if (beats.length === 0) return { rests: 0, lengths: [] };

  // Two notes can share a column when a string line is out of step, so a gap is never below 1.
  const starts = beats.slice(1).map((beat, i) => Math.max(1, beat.column - beats[i].column));
  // "9-10-12-9" is even once the second digit is not counted as space.
  const compact = starts.map((gap, i) => Math.max(1, gap - beats[i].width + 1));
  const useCompact = unevenness(compact) < unevenness(starts);
  const gaps = useCompact ? compact : starts;
  const lastBeat = beats[beats.length - 1];
  const lastGap = width - lastBeat.column - (useCompact ? lastBeat.width - 1 : 0);
  const lead = beats[0].column;

  let unit = gaps.length ? smallest(gaps) : Math.max(1, lastGap);
  for (;;) {
    // A few dashes after the bar line are padding, not a rest.
    const rests = lead <= Math.max(3, unit) ? 0 : Math.floor(lead / unit);
    const lengths = gaps.map((gap) => toWritableLength(Math.round(gap / unit)));
    // Half a unit too much before the bar line is padding as well.
    lengths.push(toWritableLength(Math.ceil(lastGap / unit - 0.5)));
    if (rests + lengths.reduce((sum, length) => sum + length, 0) <= maxUnitsPerBar) {
      return { rests, lengths };
    }
    unit *= 2;
  }
}

/** How far the gaps are from being whole multiples of the smallest one. */
function unevenness(gaps: number[]): number {
  if (gaps.length === 0) return 0;
  const unit = smallest(gaps);
  return gaps.reduce((sum, gap) => sum + Math.abs(gap / unit - Math.round(gap / unit)), 0);
}

function smallest(values: number[]): number {
  return values.reduce((least, value) => Math.min(least, value));
}

/** The nearest length that is one plain or dotted note. */
function toWritableLength(units: number): number {
  let best = 1;
  for (const length of [2, 3, 4, 6, 8, 12, 16, 24, 32, 48]) {
    if (Math.abs(length - units) < Math.abs(best - units)) best = length;
  }
  return best;
}

function restLengths(units: number): number[] {
  return [32, 16, 8, 4, 2, 1].filter((length) => units & length).reverse();
}

function toDuration(length: number, unit: number): string {
  return length % 3 === 0 ? `${(unit * 1.5) / length}{d}` : `${unit / length}`;
}

function toTimeSignature(units: number, unit: number): string {
  let count = units;
  let note = unit;
  while (note < 4 || (note > 4 && count % 2 === 0)) {
    const factor = note < 4 ? 2 : 0.5;
    count *= factor;
    note *= factor;
  }
  return `${count} ${note}`;
}

// Helpers

function isDigit(character: string | undefined): boolean {
  return character !== undefined && character >= '0' && character <= '9';
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

function shorten(text: string): string {
  return text.length > 40 ? `${text.slice(0, 39)}…` : text;
}
