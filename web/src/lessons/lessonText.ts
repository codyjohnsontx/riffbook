// Reads the text of a saved lesson. A lesson is lines of two kinds: a
// sentence to say, and under it the statements that draw what the sentence
// is about. The statements are OpenUI Lang, one to a line, such as
// `shape = Scale("A", "minor pentatonic", 5)`, and OpenUI draws them (see
// library.tsx). Nothing here uses React, OpenUI or alphaTab.

/** One sentence, with the statements that appear while it is said. */
export type LessonStep = {
  sentence: string;
  statements: string[];
};

/** A name, an equals sign and a part with its arguments: `board = Fretboard(...)`. */
const STATEMENT = /^[A-Za-z_]\w*\s*=\s*[A-Z]\w*\(/;

/** The statement that holds the page of a lesson. It draws nothing of its own, so it takes no time to appear. */
const PAGE = /^[A-Za-z_]\w*\s*=\s*Lesson\(/;

/**
 * The steps of a lesson, in order. Statements written before the first
 * sentence belong to it. Null when the text has no sentence at all, which is
 * what a file that is not a lesson looks like.
 */
export function readLesson(text: string): LessonStep[] | null {
  const steps: LessonStep[] = [];
  let early: string[] = [];
  for (const line of text.split(/\r?\n/).map((each) => each.trim())) {
    if (line === '') {
      continue;
    }
    if (STATEMENT.test(line)) {
      (steps.at(-1)?.statements ?? early).push(line);
    } else {
      steps.push({ sentence: line, statements: early });
      early = [];
    }
  }
  // A page of a website answers with markup, not with sentences and statements.
  if (steps.length === 0 || /^<(!doctype|html)/i.test(text.trimStart())) {
    return null;
  }
  return steps;
}

/**
 * What is drawn once `shown` statements of step `at` have appeared: those,
 * and every statement of the steps before. A name that is written again
 * later replaces what it stood for, which OpenUI works out from the order.
 */
export function programAt(steps: LessonStep[], at: number, shown: number) {
  const lines = steps.slice(0, at).flatMap((step) => step.statements);
  lines.push(...(steps[at]?.statements.slice(0, shown) ?? []));
  return lines.join('\n');
}

/**
 * When each statement of a step appears, as a share of the sentence from 0
 * to 1. The first appears as the sentence starts and the rest are spread
 * over it. The statement for the page, which draws nothing of its own,
 * appears together with the one after it.
 */
export function revealTimes(statements: string[]) {
  const drawn = statements.filter((line) => !PAGE.test(line)).length;
  let before = 0;
  return statements.map((line) => {
    const at = drawn === 0 ? 0 : Math.min(before, drawn - 1) / drawn;
    if (!PAGE.test(line)) {
      before += 1;
    }
    return at;
  });
}
