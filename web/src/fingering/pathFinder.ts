import { pitchAt, type Position, type Tuning } from './tunings.ts';

/** The MIDI notes that start together, in any order. An empty beat is a rest. */
export type Beat = readonly number[];

/**
 * One entry per note of the beat, in the same order. Undefined marks a note that has no playable
 * position: it is outside the range of the instrument, or the notes of the beat that are in range
 * cannot be held together, in which case all of them are marked.
 */
export type Fingering = readonly (Position | undefined)[];

/** A way to play one beat: where the notes are, and the fret the index finger is at. */
interface Hold {
  readonly positions: readonly Position[];
  readonly hand: number;
  /** The mean string number, to measure how far the picking hand moves. */
  readonly centre: number;
  readonly cost: number;
}

// Only the ratios matter. They were set by hand until the shapes in pathFinder.test.ts came out as
// they are usually taught: moving or stretching the hand costs most, crossing strings costs a
// little, and open strings save a finger near the nut. Height on the neck counts for each note, so
// a full chord on its own takes its low shape, while a line of single notes can stay in a high position.
// A skipped string is an unplayed one between the lowest and highest played strings. It counts for
// three or more notes within an octave, so that power chords keep their usual shape, which can be
// strummed. Wider chords are usually picked, and skip strings to stay in open position.
const costs = {
  shift: 1,
  shiftPerFret: 0.5,
  stretch: 2,
  spanPerFret: 0.25,
  perString: 0.3,
  finger: 0.25,
  barre: 0.5,
  // High enough that an index finger barre that stops short is only used when nothing else can be held.
  shortBarre: 100,
  openAwayFromNut: 1,
  heightPerNote: 0.02,
  skippedString: 3,
};

/** Frets between the index finger and the highest note. 3 is one finger per fret, 4 a stretch. */
const maxReach = 4;
const maxFingers = 4;
const octave = 12;
/** From this fret up, an open string no longer belongs to the position the hand is in. */
const awayFromNut = 5;
/** The cheapest voicings kept for each beat, which bounds the time per beat. */
const maxVoicings = 32;

/** The cost of the fingers needed, or undefined when four fingers are not enough. */
function fingerCost(positions: readonly Position[], lowestFret: number): number | undefined {
  const fretted = positions.filter(({ fret }) => fret > 0);
  if (fretted.length <= maxFingers) {
    return fretted.length * costs.finger;
  }
  // Each fret can have a barre. The barring finger comes from the side of string 1. It would stop any
  // open string it crosses, and no other finger can reach a lower fret underneath it. On the lowest
  // fret it is the index finger, which takes every note there. When it cannot, it may stop short and
  // leave the rest to other fingers, as a last resort.
  let fingers = 0;
  let savedByShortBarre = 0;
  for (const barreFret of new Set(fretted.map(({ fret }) => fret))) {
    const strings = fretted.filter(({ fret }) => fret === barreFret).map(({ string }) => string);
    const from = Math.min(...strings);
    const ends = strings.filter(
      (to) => !positions.some(({ string, fret }) => fret < barreFret && string < to && (fret > 0 || string > from)),
    );
    const barred = Math.max(1, ...ends.map((to) => strings.filter((string) => string <= to).length));
    fingers += 1 + strings.length - barred;
    if (barreFret === lowestFret && barred < strings.length) {
      fingers += barred - 1;
      savedByShortBarre = barred - 1;
    }
  }
  if (fingers <= maxFingers) {
    return fingers * costs.finger + costs.barre;
  }
  fingers -= savedByShortBarre;
  return fingers > maxFingers ? undefined : fingers * costs.finger + costs.barre + costs.shortBarre;
}

/** The hand placements that can hold these positions. Empty when none can. */
function holdsFor(positions: readonly Position[], highestFret: number, avoidSkips: boolean): Hold[] {
  const frets = positions.map(({ fret }) => fret).filter((fret) => fret > 0);
  const lowest = frets.length > 0 ? Math.min(...frets) : Math.max(1, highestFret);
  const highest = frets.length > 0 ? Math.max(...frets) : 1;
  const fingers = fingerCost(positions, lowest);
  if (fingers === undefined || (frets.length > 0 && highest - lowest > maxReach)) {
    return [];
  }
  const strings = positions.map(({ string }) => string);
  const centre = strings.reduce((sum, string) => sum + string, 0) / strings.length;
  const skipped = avoidSkips ? Math.max(...strings) - Math.min(...strings) + 1 - strings.length : 0;
  const open = positions.length - frets.length;
  const holds: Hold[] = [];
  // With a barre, the index finger plays the lowest fret. With only open strings, the hand can be anywhere.
  const firstHand = frets.length > maxFingers ? lowest : Math.max(1, highest - maxReach);
  for (let hand = firstHand; hand <= lowest; hand++) {
    const cost =
      fingers +
      skipped * costs.skippedString +
      (frets.length > 0 ? (highest - lowest) * costs.spanPerFret : 0) +
      (highest - hand >= maxReach ? costs.stretch : 0) +
      (hand >= awayFromNut ? open * costs.openAwayFromNut : 0) +
      hand * positions.length * costs.heightPerNote;
    holds.push({ positions, hand, centre, cost });
  }
  return holds;
}

/** Every playable way to put the notes on different strings, cut to the cheapest `maxVoicings`. */
function holdsOf(
  choices: readonly (readonly Position[])[],
  highestFret: number,
  strings: number,
  avoidSkips: boolean,
): Hold[] {
  if (choices.length === 0 || choices.length > strings) {
    return [];
  }
  const voicings: Hold[][] = [];
  const chosen: Position[] = [];
  const choose = (lowest: number, highest: number) => {
    if (chosen.length === choices.length) {
      const holds = holdsFor([...chosen], highestFret, avoidSkips);
      if (holds.length > 0) voicings.push(holds);
      return;
    }
    for (const position of choices[chosen.length]) {
      const { string, fret } = position;
      const low = fret > 0 ? Math.min(lowest, fret) : lowest;
      const high = Math.max(highest, fret);
      if (high - low > maxReach || chosen.some((other) => other.string === string)) continue;
      chosen.push(position);
      choose(low, high);
      chosen.pop();
    }
  };
  choose(Infinity, 0);
  const cheapest = (holds: Hold[]) => Math.min(...holds.map(({ cost }) => cost));
  return voicings
    .sort((a, b) => cheapest(a) - cheapest(b))
    .slice(0, maxVoicings)
    .flat();
}

function moveCost(from: Hold, to: Hold): number {
  const frets = Math.abs(from.hand - to.hand);
  const shift = frets > 0 ? costs.shift + frets * costs.shiftPerFret : 0;
  return shift + Math.abs(from.centre - to.centre) * costs.perString;
}

/**
 * Picks a string and fret for every note, choosing the cheapest way through the whole passage
 * (Viterbi). Returns one fingering per beat. Pitches are never changed and notes never dropped.
 * Frets are counted from the capo, and stay on the neck given by `tuning.frets`.
 */
export function findFingering(beats: readonly Beat[], tuning: Tuning, capo = 0): Fingering[] {
  const highestFret = tuning.frets - capo;
  const positionsOf = (note: number): Position[] =>
    tuning.strings.flatMap((_, index) => {
      const string = index + 1;
      const open = pitchAt(tuning, { string, fret: 0 }, capo);
      const position = { string, fret: open === undefined ? -1 : note - open };
      return position.fret <= highestFret && pitchAt(tuning, position, capo) === note ? [position] : [];
    });

  // Voicings that cost the same are settled by the order of the notes, so every beat is searched from
  // high to low, whatever order it is given in. On the ukulele that settles B7 as the usual 2 3 2 2.
  const orders = beats.map((beat) => [...beat.keys()].sort((a, b) => beat[b] - beat[a]));

  // Music repeats itself, so each different beat is worked out once.
  const known = new Map<string, { inRange: boolean[]; holds: Hold[] }>();
  const options = orders.map((order, index) => {
    const beat = order.map((note) => beats[index][note]);
    const key = beat.join();
    let found = known.get(key);
    if (!found) {
      const choices = beat.map(positionsOf);
      const inRange = choices.map(({ length }) => length > 0);
      const played = beat.filter((_, note) => inRange[note]);
      const avoidSkips = played.length > 2 && played[0] - played[played.length - 1] <= octave;
      const holds = holdsOf(choices.filter((_, note) => inRange[note]), highestFret, tuning.strings.length, avoidSkips);
      found = { inRange, holds };
      known.set(key, found);
    }
    return found;
  });

  // Rests and beats that cannot be played do not move the hand, so the path goes past them.
  const steps = options.map(({ holds }) => holds).filter(({ length }) => length > 0);
  const cameFrom: number[][] = [];
  let totals: number[] = [];
  steps.forEach((holds, step) => {
    const before = steps[step - 1] ?? [];
    const previousTotals = totals;
    const back: number[] = [];
    totals = holds.map((hold, index) => {
      let best = step === 0 ? 0 : Infinity;
      for (let from = 0; from < before.length; from++) {
        const total = previousTotals[from] + moveCost(before[from], hold);
        if (total < best) {
          best = total;
          back[index] = from;
        }
      }
      return best + hold.cost;
    });
    cameFrom.push(back);
  });

  const path: Hold[] = [];
  let at = totals.indexOf(Math.min(...totals));
  for (let step = steps.length - 1; step >= 0; step--) {
    path[step] = steps[step][at];
    at = cameFrom[step][at];
  }

  let step = 0;
  return options.map(({ inRange, holds }, index) => {
    const fingering: (Position | undefined)[] = inRange.map(() => undefined);
    if (holds.length === 0) return fingering;
    const { positions } = path[step++];
    let next = 0;
    orders[index].forEach((note, sorted) => {
      if (inRange[sorted]) fingering[note] = positions[next++];
    });
    return fingering;
  });
}
