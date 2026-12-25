import type { NoteMark } from './notes.ts';

/**
 * The notes under the player's cursor, handed from the player to a display
 * that lights them. The display is told inside the call that reports them,
 * so it changes when the cursor does, and the screen is not drawn again in
 * between.
 */
export type CursorNotes = {
  report(notes: NoteMark[]): void;
  /**
   * Tells `heard` the notes as they are now, and again each time they are
   * reported, until the function this gives back is called.
   */
  listen(heard: (notes: NoteMark[]) => void): () => void;
};

export function createCursorNotes(): CursorNotes {
  let now: NoteMark[] = [];
  const listeners = new Set<(notes: NoteMark[]) => void>();
  return {
    report(notes) {
      now = notes;
      listeners.forEach((heard) => heard(notes));
    },
    listen(heard) {
      listeners.add(heard);
      heard(now);
      return () => {
        listeners.delete(heard);
      };
    },
  };
}
