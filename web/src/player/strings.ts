import type { CSSProperties } from 'react';

/** How many string colours the look has. A string past the last one starts again at the first. */
export const STRING_COLOURS = 8;

/** The style that gives an element the colour of a string, counted from 1, the highest. */
export function stringColour(number: number) {
  return { '--string': `var(--string-${((number - 1) % STRING_COLOURS) + 1})` } as CSSProperties;
}
