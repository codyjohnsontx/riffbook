// Joins the reader of a lesson (runner.ts) to the tab on the lesson's page.
// The reader asks for bars to be played and waits for them. The Score on the
// page, which holds the player, says here what it can play. Nothing here
// uses React, OpenUI or alphaTab.
import type { Loop } from '../player/practice.ts';
import { barsInWords } from './parts.ts';
import type { ListenPart, Stage } from './runner.ts';

/** What the Score on the page lets a lesson do with its tab. */
export type Desk = {
  /** The bars its statements ask to be played, in the order they are written. */
  listens(): ListenPart[];
  barCount(): number;
  /** Answers true once the sounds can be played and the player is still, and false when the sounds did not load. */
  ready(): Promise<boolean>;
  /** Plays bars once, counted from 0, and tells `ended` whether they were heard to their end. */
  playBars(range: Loop, ended: (heard: boolean) => void): void;
  stopBars(): void;
  pause(): void;
  play(): void;
};

export type LessonStage = {
  /** What the reader of the lesson is given. */
  stage: Stage;
  /** The Score that is on the page now, or null when there is none. Bars being played on another are given up. */
  setDesk(desk: Desk | null): void;
};

export function createLessonStage(): LessonStage {
  let desk: Desk | null = null;
  /**
   * The bars being waited for: the Score that plays them, how to end the wait, whether they have
   * started, and how to start them, which is done again when the lesson goes on before they have.
   */
  let waiting: {
    desk: Desk;
    finish: (problem: string | null) => void;
    playing: boolean;
    begin: () => void;
  } | null = null;
  let paused = false;

  /** Ends the wait. Bars that are playing are given up first. */
  function finish(problem: string | null, giveUp = false) {
    const was = waiting;
    waiting = null;
    if (giveUp && was?.playing) {
      was.desk.stopBars();
    }
    was?.finish(problem);
  }

  return {
    stage: {
      listens: () => desk?.listens() ?? [],

      listen(part) {
        const bars = barsInWords(part.from, part.to);
        const notPlayed = `${bars[0].toUpperCase()}${bars.slice(1)} could not be played, so the lesson went on.`;
        const at = desk;
        if (!at) {
          return Promise.resolve(`The lesson asked to play ${bars}, but no tab is shown.`);
        }
        finish(notPlayed, true);
        return new Promise((resolve) => {
          const begin = () => {
            // The learner may have left the tab playing, and bars are only started on a player that is still.
            at.pause();
            void at.ready().then((ready) => {
              // While the lesson is paused nothing starts: these bars begin again when it goes on.
              if (waiting !== mine || mine.playing || paused) {
                return;
              }
              if (!ready) {
                finish(`The sounds did not load, so ${bars} could not be played.`);
                return;
              }
              const count = at.barCount();
              const whole = Number.isInteger(part.from) && Number.isInteger(part.to);
              if (!whole || part.from < 1 || part.from > part.to || part.to > count) {
                finish(`The lesson asked to play ${bars}: this exercise only has bars 1 to ${count}.`);
                return;
              }
              mine.playing = true;
              at.playBars({ from: part.from - 1, to: part.to - 1 }, (heard) => {
                if (waiting === mine) {
                  finish(heard ? null : notPlayed);
                }
              });
            });
          };
          const mine: NonNullable<typeof waiting> = { desk: at, finish: resolve, playing: false, begin };
          waiting = mine;
          if (!paused) {
            begin();
          }
        });
      },

      pause() {
        paused = true;
        if (waiting?.playing) {
          waiting.desk.pause();
        }
      },

      resume() {
        paused = false;
        if (waiting?.playing) {
          waiting.desk.play();
        } else {
          waiting?.begin();
        }
      },

      stop() {
        paused = false;
        finish(null, true);
      },
    },

    setDesk(next) {
      if (waiting && waiting.desk !== next) {
        finish('The tab was changed while the lesson was playing it, so the lesson went on.', true);
      }
      desk = next;
    },
  };
}
