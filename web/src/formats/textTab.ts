/**
 * Reads plain-text (ASCII) tablature into alphaTex.
 *
 * The input is untrusted, so every pass over it is linear, its size is capped, and none of its text is
 * copied into the alphaTex. Anything that is not understood ends up in `issues` with its position.
 *
 * Guitar and bass blocks become two tracks of one tab. A known limit: a single 5-string block that does not have all
 * the usual bass string names, next to several 6-string blocks, may be a guitar block with a string missing, so it is
 * reported and not read as a bass.
 *
 * Plain-text tabs are ambiguous. The reader reports most of what it guessed, but not every guess, and odd
 * layouts can still be misread without an issue.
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
  /** A bar line that the other strings do not have, a bar that had to be split, or bars that differ between the tracks. */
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

export interface TextTabTrack {
  /** Taken from the strings, for example `Bass`. It is never text from the input. */
  name: string;
  /** MIDI program, from 0. */
  instrument: number;
  /** Open strings from the top line down, for example `E4`. */
  tuning: string[];
}

export type TextTabResult =
  | {
      status: 'ok';
      alphaTex: string;
      /** A guitar and a bass in the order they first appear, or the one instrument of the tab. */
      tracks: TextTabTrack[];
      /** The tuning of the first track. */
      tuning: string[];
      barCount: number;
      /** Notes of all tracks together. */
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
  { name: 'Bass', instrument: 33, strings: 'G2 D2 A1 E1' },
  { name: 'Ukulele', instrument: 24, strings: 'A4 E4 C4 G4' },
  { name: 'Baritone ukulele', instrument: 24, strings: 'E4 B3 G3 D3' },
  { name: 'Mandolin', instrument: 25, strings: 'E5 A4 D4 G3' },
  { name: 'Bass', instrument: 33, strings: 'G2 D2 A1 E1 B0' },
  { name: 'Banjo', instrument: 105, strings: 'D4 B3 G3 D3 G4' },
  { name: 'Guitar', instrument: 25, strings: 'E4 B3 G3 D3 A2 E2' },
  { name: 'Guitar', instrument: 25, strings: 'E4 B3 G3 D3 A2 E2 B1' },
  { name: 'Guitar', instrument: 25, strings: 'E4 B3 G3 D3 A2 E2 B1 F#1' },
].map(({ strings, ...rest }) => ({ ...rest, tuning: strings.split(' ') }));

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

/** A block whose bars have been read. */
interface Block {
  track: number;
  topLine: StringLine;
  bars: Bar[];
}

/** Blocks of one track with no other track between them. */
interface Run {
  track: number;
  blocks: Block[];
  barCount: number;
}

interface PlacedBar {
  bar: Bar;
  topLine: StringLine;
}

/** Bars of several tracks that share their columns. */
interface Grid {
  width: number;
  notes: Note[];
  tracks: { track: number; notes: Set<Note> }[];
  topLine: StringLine;
  /** Where the bar starts in the top line. */
  column: number;
}

/** A part of a grid that fits in one written bar. */
interface Piece {
  beats: Beat[];
  width: number;
}

/** Finished text, or notes with their length. */
type BarItem = string | { notes: Note[]; duration: string };

interface Note {
  /** Tells the notes of different tracks apart. */
  part: number;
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
  const parts = chooseBlocks(findSystems(text, issues), issues);
  const read = parts
    .map((systems, part) => ({
      track: chooseTuning(systems, issues),
      blocks: systems.map((system) => ({ topLine: system[0], bars: readSystem(system, part, issues) })),
    }))
    // Frets that could not be read have been reported, and a track needs at least one note.
    .filter(({ blocks }) => blocks.some(({ bars }) => bars.some(({ notes }) => notes.length > 0)));

  const tracks = read.map(({ track }) => track);
  const writer = new BarWriter(tracks.length, issues);
  const blocks = read.flatMap(({ blocks }, track) => blocks.map((block) => ({ ...block, track })));
  for (const bars of lineUpBlocks(blocks, tracks, issues)) {
    writer.addBar(bars);
  }
  const written = writer.finish();

  issues.sort((a, b) => a.line - b.line || a.column - b.column);
  if (tracks.length === 0) {
    return { status: 'no-tab', issues };
  }
  return {
    status: 'ok',
    alphaTex: tracks
      .map(({ name, instrument, tuning }, i) => {
        const head = tracks.length > 1 ? `\\track "${name}"\n\\instrument ${instrument}\n` : '';
        return `${head}\\tuning (${tuning.join(' ')})\n${written[i]}\n`;
      })
      .join(''),
    tracks,
    tuning: tracks[0].tuning,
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
    for (const block of splitGroup(group)) {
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
function splitGroup(group: StringLine[]): StringLine[][] {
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
      return runs.flatMap(splitRepeats);
    }
  }
  return splitRepeats(group);
}

function splitRepeats(group: StringLine[]): StringLine[][] {
  const names = group.map(({ label, number }) => label?.pitchClass ?? number);
  for (let size = minStrings; size <= maxStrings && size < group.length; size++) {
    const repeats =
      group.length % size === 0 &&
      names.every((name, i) => name !== null && (i < size || name === names[i - size]));
    if (repeats) return chunk(group, size);
  }
  if (group.length > maxStrings) {
    const blocks = splitGuitarAndBass(group);
    if (blocks) return blocks;
  }
  return group.length > maxStrings && group.length % 6 === 0 ? chunk(group, 6) : [group];
}

/** Splits named strings into guitar blocks of 6 and bass blocks of 5 or 4, or gives null if that is not possible. */
function splitGuitarAndBass(group: StringLine[]): StringLine[][] | null {
  // The size of the block at each line from which the rest can be split. Going backwards tells 5 strings from 4.
  const sizes: (number | undefined)[] = [];
  sizes[group.length] = 0;
  for (let start = group.length - minStrings; start >= 0; start--) {
    sizes[start] = [6, 5, 4].find(
      (size) => sizes[start + size] !== undefined && hasStandardNames(group.slice(start, start + size)),
    );
  }
  const blocks: StringLine[][] = [];
  let start = 0;
  for (let size = sizes[0]; size; size = sizes[start]) {
    blocks.push(group.slice(start, start + size));
    start += size;
  }
  return blocks.some(({ length }) => length === 6) && blocks.some(({ length }) => length < 6) ? blocks : null;
}

/** Whether every string is named and the names are the first known tuning for the string count, maybe lowered. */
function hasStandardNames(system: System): boolean {
  const labels = system.map(({ label }) => label);
  return labels.every((label) => label) && findTuning(labels).lowered !== null;
}

/** Gives the blocks of each track: a guitar and a bass, or else only those with the most common string count. */
function chooseBlocks(systems: System[], issues: TextTabIssue[]): System[][] {
  const named = new Map<number, System>();
  for (const system of systems) {
    if (!named.has(system.length) && system.some(({ label }) => label)) named.set(system.length, system);
  }
  const isBass = (system: System) => {
    const names = system.some(({ label }) => label) ? system : (named.get(system.length) ?? system);
    return system.length < 6 && findTuning(names.map(({ label }) => label)).known.name === 'Bass';
  };

  const guitars = mostCommonKind(systems.filter(({ length }) => length >= 6));
  const basses = systems.filter(isBass);
  const fiveStrings = basses.filter(({ length }) => length === 5);
  const mayBeGuitar =
    guitars.length > 1 && guitars[0].length === 6 && fiveStrings.length === 1 && !hasStandardNames(fiveStrings[0]);
  const bass = mostCommonKind(mayBeGuitar ? basses.filter(({ length }) => length !== 5) : basses);

  const isPair = guitars.some(isPlayed) && bass.some(isPlayed);
  const chosen = (isPair ? [guitars, bass] : [mostCommonKind(systems)]).filter(({ length }) => length > 0);
  const read = new Set(chosen.flat());
  for (const system of systems) {
    if (read.has(system)) continue;
    reportLines(
      system,
      issues,
      isPair
        ? `Not read: this block fits neither the guitar with ${guitars[0].length} strings nor the bass with ${bass[0].length}.`
        : `Not read: this block has ${system.length} strings and the tab has ${chosen[0][0].length}.`,
    );
  }
  return chosen.sort(([a], [b]) => a[0].line - b[0].line);
}

/** The blocks with the most common string count, leaving out counts without any notes if others have some. */
function mostCommonKind(systems: System[]): System[] {
  const played = new Set(systems.filter(isPlayed).map(({ length }) => length));
  const counts = new Map<number, number>();
  for (const { length } of systems) {
    if (played.size === 0 || played.has(length)) counts.set(length, (counts.get(length) ?? 0) + 1);
  }
  let strings = 0;
  for (const [length, count] of counts) {
    if (count > (counts.get(strings) ?? 0)) strings = length;
  }
  return systems.filter(({ length }) => length === strings);
}

function isPlayed(system: System): boolean {
  return system.some(({ hasNotes }) => hasNotes);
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

function chooseTuning(systems: System[], issues: TextTabIssue[]): TextTabTrack {
  const strings = systems[0].length;
  const labelled = systems.find((system) => system.some(({ label }) => label));
  const labels = labelled?.map(({ label }) => label) ?? systems[0].map(() => null);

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

  const unnamed = systems.flat().find(({ label, number }) => !label && number === null);
  if (unnamed) {
    issues.push({
      kind: 'tuning',
      line: unnamed.line + 1,
      column: unnamed.source.length - unnamed.source.trimStart().length + 1,
      text: shorten(unnamed.source.trim()),
      message: labels.every((label) => label)
        ? 'The strings without names were read with the names given elsewhere in the tab.'
        : `There are strings without names, so the number of strings (${strings}) and the tuning were guessed from the line count.`,
    });
  }

  const { candidates, exact, lowered, known } = findTuning(labels);
  const { name, instrument, tuning: base } = known;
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
  return { name, instrument, tuning };
}

/** The known tuning that fits the names best, and whether it fits exactly or with the strings lowered. */
function findTuning(labels: (Label | null)[]) {
  const candidates = knownTunings.filter(({ tuning }) => tuning.length === labels.length);
  const exact = candidates.find(({ tuning }) => hasNames(labels, tuning));
  const lowered = loweredShifts(labels, candidates[0].tuning);
  const known =
    exact ??
    (lowered
      ? candidates[0]
      : candidates.reduce((best, other) =>
          distance(labels, other.tuning) < distance(labels, best.tuning) ? other : best,
        ));
  return { candidates, exact, lowered: exact && exact !== candidates[0] ? null : lowered, known };
}

function hasNames(labels: (Label | null)[], tuning: string[]): boolean {
  return tuning.every((name, i) => labels[i]?.pitchClass === pitchOf(name) % 12);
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

function readSystem(uncut: System, part: number, issues: TextTabIssue[]): Bar[] {
  const system = cutTails(uncut);
  const { bars, sharedBarLines } = findBars(system);
  system.forEach((line, i) => readString(line, part, i + 1, bars, sharedBarLines, issues));

  for (const line of system) {
    for (const { 0: text, index } of line.body.matchAll(/(?<![^|\s])(?:x ?\d+|\d+ ?x)(?![^|\s])/gi)) {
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
  return bars;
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
  part: number,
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
      part,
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

// Lining up tracks

/**
 * Gives the bars that are played together, with one place for each track.
 *
 * Blocks of one track in a row are a run. The run of another track after it stands for the same bars if it has as
 * many, whether the tracks take turns or are written out one after the other.
 */
function lineUpBlocks(blocks: Block[], tracks: TextTabTrack[], issues: TextTabIssue[]): (PlacedBar | undefined)[][] {
  const sections: Run[][] = [];
  for (const block of [...blocks].sort((a, b) => a.topLine.line - b.topLine.line)) {
    let section = sections.at(-1);
    let run = section?.at(-1);
    if (!section || !run || run.track !== block.track) {
      if (!section || section.some(({ track }) => track === block.track)) sections.push((section = []));
      section.push((run = { track: block.track, blocks: [], barCount: 0 }));
    }
    run.blocks.push(block);
    run.barCount += block.bars.length;
  }

  const report = ({ line, source }: StringLine, message: string) =>
    issues.push({
      kind: 'bar',
      line: line + 1,
      column: source.length - source.trimStart().length + 1,
      text: shorten(source.trim()),
      message,
    });
  const resting = new Set<number>();
  const reportRest = (track: number, topLine: StringLine) => {
    if (resting.has(track)) return;
    resting.add(track);
    const { name } = tracks[track];
    report(
      topLine,
      `The ${name} track rests here, and wherever else it has no block. Its blocks were taken to go with the block above them.`,
    );
  };

  const rows: (PlacedBar | undefined)[][] = [];
  for (const section of sections) {
    const [first, ...others] = section;
    const start = rows.length;
    const place = ({ track, blocks: placed }: Run, offset: number) => {
      let row = start + offset;
      for (const { bars, topLine } of placed) {
        for (const bar of bars) {
          rows[row] ??= tracks.map(() => undefined);
          rows[row++][track] = { bar, topLine };
        }
      }
    };

    place(first, 0);
    for (const run of others) {
      const isBelowLast =
        sections.length > 1 && run.blocks.length === 1 && first.blocks.at(-1)?.bars.length === run.barCount;
      if (run.barCount === first.barCount) {
        place(run, 0);
      } else if (isBelowLast) {
        place(run, first.barCount - run.barCount);
        reportRest(run.track, first.blocks[0].topLine);
      } else {
        place(run, 0);
        report(
          run.blocks[0].topLine,
          `It is unclear which bars of the ${tracks[first.track].name} track these go with, because there are ${run.barCount} here and ${first.barCount} there. Both start at the same bar.`,
        );
      }
    }
    tracks.forEach((_, track) => {
      if (section.every((run) => run.track !== track)) reportRest(track, first.blocks[0].topLine);
    });
  }
  return rows;
}

// Writing alphaTex

class BarWriter {
  noteCount = 0;
  barCount = 0;
  /**
   * What each bar holds, for each track: finished text, or notes with their length. Whether a slide or hammer-on
   * reaches its target is only known at the end.
   */
  private readonly tracks: BarItem[][][];
  private readonly issues: TextTabIssue[];
  private timeSignature = '';

  constructor(trackCount: number, issues: TextTabIssue[]) {
    this.tracks = Array.from({ length: trackCount }, () => []);
    this.issues = issues;
  }

  /** Adds what the tracks play together. It is more than one bar if there are too many notes for one. */
  addBar(row: (PlacedBar | undefined)[]) {
    // Bars that are equally wide have the same columns, so one grid of beats gives the lengths for all of them.
    const grids = new Map<number, Grid>();
    row.forEach((placed, track) => {
      if (!placed) return;
      const { bar, topLine } = placed;
      const width = bar.segments.reduce((widest, { end, origin }) => Math.max(widest, end - origin), 0);
      const grid = grids.get(width) ?? { width, notes: [], tracks: [], topLine, column: bar.segments[0].origin };
      grids.set(width, grid);
      for (const note of bar.notes) grid.notes.push(note);
      grid.tracks.push({ track, notes: new Set(bar.notes) });
    });

    const split = [...grids.values()].map((grid) => ({ grid, pieces: this.splitGrid(grid) }));
    const count = split.reduce((most, { pieces }) => Math.max(most, pieces.length), 0);
    const played = split.filter(({ grid }) => grid.notes.length > 0);
    if (played.length > 1) {
      const { topLine, column } = played[1].grid;
      this.issues.push({
        kind: 'bar',
        line: topLine.line + 1,
        column: topLine.columnOf(column) + 1,
        text: '',
        message: 'The tracks may not line up here, because this bar is not equally wide in both.',
      });
    }
    for (let i = 0; i < count; i++) {
      this.addPieces(split.flatMap(({ grid, pieces }) => (pieces[i] ? [{ grid, ...pieces[i] }] : [])));
    }
  }

  private splitGrid({ notes, width, topLine, column }: Grid): Piece[] {
    const beats = toBeats(notes);
    if (beats.length <= maxUnitsPerBar) return [{ beats, width }];
    this.issues.push({
      kind: 'bar',
      line: topLine.line + 1,
      column: topLine.columnOf(column) + 1,
      text: '',
      message: `This bar has ${beats.length} notes in a row, so it was split into bars of ${splitBarBeats}.`,
    });
    const parts = chunk(beats, splitBarBeats);
    return parts.map((part, i) => {
      const shift = i === 0 ? 0 : part[0].column;
      const end = parts[i + 1]?.[0].column ?? width;
      return { beats: part.map((beat) => ({ ...beat, column: beat.column - shift })), width: end - shift };
    });
  }

  private addPieces(pieces: (Piece & { grid: Grid })[]) {
    const timed = pieces
      .filter(({ beats }) => beats.length > 0)
      .map(({ grid, beats, width }) => {
        const { rests, lengths } = beatLengths(beats, width);
        const units = rests + lengths.reduce((sum, length) => sum + length, 0);
        const unit = [1, 2, 4, 8, 16].find((note) => units < note * 1.5) ?? 32;
        return { grid, beats, rests, lengths, units, unit };
      });
    // A lone whole rest fills its bar whatever the time signature is.
    const bars: BarItem[][] = this.tracks.map(() => ['r.1']);

    if (timed.length > 0) {
      const longest = timed.reduce((a, b) => (b.units / b.unit > a.units / a.unit ? b : a));
      for (const { grid, beats, rests, lengths, units, unit } of timed) {
        const missing = (longest.units / longest.unit - units / unit) * 32;
        for (const { track, notes } of grid.tracks) {
          const own = beats.map((beat) => beat.notes.filter((note) => notes.has(note)));
          if (own.every(({ length }) => length === 0)) continue;
          bars[track] = [...writeBeats(own, rests, lengths, unit), ...writeRests(missing, 32)];
        }
      }
      const timeSignature = toTimeSignature(longest.units, longest.unit);
      if (timeSignature !== this.timeSignature) {
        this.timeSignature = timeSignature;
        bars[0].unshift(`\\ts ${timeSignature}`);
      }
    }

    for (const { notes } of pieces.flatMap(({ beats }) => beats)) {
      for (const note of notes) note.outputBar = this.barCount;
      this.noteCount += notes.length;
    }
    this.barCount++;
    bars.forEach((bar, track) => this.tracks[track].push(bar));
  }

  /** Drops marks that lead nowhere and gives the bars of each track. */
  finish(): string[] {
    return this.tracks.map((bars) => bars.map((bar) => bar.map((item) => this.writeItem(item)).join(' ')).join(' |\n'));
  }

  private writeItem(item: BarItem): string {
    if (typeof item === 'string') return item;
    const texts = item.notes.map((note) => this.writeNote(note));
    return `${texts.length === 1 ? texts[0] : `(${texts.join(' ')})`}.${item.duration}`;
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
}

/** Writes one track of a grid. A note lasts until the track's next one, also past beats that only others have. */
function writeBeats(beats: Note[][], rests: number, lengths: number[], unit: number): BarItem[] {
  const items: BarItem[] = [];
  let waiting: Note[] = [];
  let units = rests;
  const write = () => {
    if (waiting.length === 0) {
      items.push(...writeRests(units, unit));
      return;
    }
    // What one plain or dotted note cannot fill is left to rests.
    const length = writableLengths.findLast((writable) => writable <= units) ?? 1;
    items.push({ notes: waiting, duration: toDuration(length, unit) }, ...writeRests(units - length, unit));
  };
  beats.forEach((notes, i) => {
    if (notes.length > 0) {
      write();
      waiting = notes;
      units = 0;
    }
    units += lengths[i];
  });
  write();
  return items;
}

function writeRests(units: number, unit: number): string[] {
  return restLengths(units).map((length) => `r.${toDuration(length, unit)}`);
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
      beat.notes.every(({ part, string }) => part !== note.part || string !== note.string);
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

/** Lengths that are one plain or dotted note. */
const writableLengths = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48];

/** The nearest length that is one plain or dotted note. */
function toWritableLength(units: number): number {
  let best = 1;
  for (const length of writableLengths) {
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
