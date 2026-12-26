// How a part of a lesson reads the statements written inside it. OpenUI
// hands a part such as Fretboard the statements it lists (a Scale, a Chord)
// as plain descriptions: the name of the part and what it was given. The
// part draws them itself.

/** A statement as the part it is written inside gets it. */
export type Part = {
  type: 'element';
  typeName: string;
  /** The name the lesson gave the statement, such as `shape` in `shape = Scale(...)`. */
  statementId?: string;
  props: Record<string, unknown>;
};

function isPart(value: unknown): value is Part {
  const part = value as Partial<Part> | null;
  return (
    typeof part === 'object' &&
    part !== null &&
    part.type === 'element' &&
    typeof part.typeName === 'string' &&
    typeof part.props === 'object' &&
    part.props !== null
  );
}

/** The statements in a list a part was given. Anything else in it, such as a name not written yet, is left out. */
export function partsOf(value: unknown): Part[] {
  return Array.isArray(value) ? value.filter(isPart) : [];
}

/** What a statement was given under a name, when it is words. */
export function wordsOf(part: Part, name: string) {
  const value = part.props[name];
  return typeof value === 'string' ? value : '';
}

/** What a statement was given under a name, when it is a number. */
export function numberOf(part: Part, name: string) {
  const value = part.props[name];
  return typeof value === 'number' ? value : Number.NaN;
}

/** "bar 3", or "bars 1 to 2". */
export function barsInWords(from: number, to: number) {
  return from === to ? `bar ${from}` : `bars ${from} to ${to}`;
}
