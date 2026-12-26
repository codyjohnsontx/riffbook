// What the parts of a lesson share with the page they are drawn on. OpenUI
// draws the parts, and builds them again whenever the lesson's text grows,
// so what has to outlive them is kept by the page and handed down here.
import { createContext, useContext } from 'react';
import type { CursorNotes } from '../player/cursorNotes.ts';
import type { TrackInfo } from '../player/notes.ts';
import { pitchClassName, STANDARD_GUITAR } from '../theory/pitch.ts';
import type { Desk } from './stage.ts';

export type LessonPage = {
  /** The notes under the cursor of the lesson's tab. The fretboard lights them. */
  cursor: CursorNotes;
  /** The track of the tab on the page, whose strings the fretboard draws. Before a tab is shown it is a guitar in standard tuning. */
  track: TrackInfo;
  /** Says which track the tab on the page shows, or null when the tab is gone. */
  showTrack(track: TrackInfo | null): void;
  /** Gives the lesson the tab it can play bars of, or null when the tab is gone. */
  setDesk(desk: Desk | null): void;
  /** The lesson is being read, so the keys of its tab, except the speed, wait. */
  busy: boolean;
  /** The bars the lesson has in hand, as LessonState in runner.ts has them. The keys of its tab, except the speed, wait for these too. */
  listening: { from: number; to: number } | null;
};

/** The neck a lesson draws on before it has shown a tab: a six-string guitar in standard tuning. */
export const STANDARD_TRACK: TrackInfo = {
  index: 0,
  name: 'Guitar',
  strings: STANDARD_GUITAR.map((midi, i) => ({ number: i + 1, note: pitchClassName(midi), midi })),
  capo: 0,
  highestFret: 0,
};

export const LessonPageContext = createContext<LessonPage | null>(null);

export function useLessonPage() {
  const page = useContext(LessonPageContext);
  if (!page) {
    throw new Error('A part of a lesson was drawn outside a lesson');
  }
  return page;
}
