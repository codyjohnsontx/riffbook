import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { DEFAULT_PRACTICE, fitPractice } from './practice.ts';
import type { Practice } from './practice.ts';
import { loadPractice, savePractice } from './practiceStore.ts';

/** Changes the settings: it is given them as they are and gives them back as they should be. */
export type ChangePractice = (to: (was: Practice) => Practice) => void;

/**
 * The practice settings of the open tab, and the way to change them. They
 * start out as any tab does. What the device kept for `tabId` replaces that a
 * moment later, unless a setting was changed in the meantime, and `onKept`
 * is told. Every change is kept on the device. Without a `tabId` nothing is
 * kept.
 */
export function usePractice(
  tabId: string | undefined,
  trackCount: number,
  barCount: number,
  onKept: (practice: Practice) => void,
) {
  const [practice, setPractice] = useState(DEFAULT_PRACTICE);
  /** The settings after the last change. Two changes can be asked for before the screen is drawn again. */
  const latest = useRef(DEFAULT_PRACTICE);
  const changed = useRef(false);
  const kept = useEffectEvent((stored: unknown) => {
    if (stored === null || changed.current) {
      return;
    }
    const fitted = fitPractice(stored, trackCount, barCount);
    latest.current = fitted;
    setPractice(fitted);
    onKept(fitted);
  });

  useEffect(() => {
    if (tabId === undefined) {
      return;
    }
    let gone = false;
    void loadPractice(tabId).then((stored) => {
      if (!gone) {
        kept(stored);
      }
    });
    return () => {
      gone = true;
    };
  }, [tabId]);

  const change: ChangePractice = (to) => {
    const next = to(latest.current);
    latest.current = next;
    changed.current = true;
    setPractice(next);
    if (tabId !== undefined) {
      void savePractice(tabId, next);
    }
  };

  return [practice, change] as const;
}
