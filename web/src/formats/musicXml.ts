/**
 * Writes an alphaTab score as MusicXML 4.0.
 *
 * alphaTab is only used for its types, so this module adds nothing of it to a bundle. Its enums are not
 * available at run time for the same reason, and their values are listed here in tables that the compiler
 * checks.
 *
 * Each track becomes a part. A staff with strings is written as one tablature staff with its tuning and capo,
 * and every note on it has its string, its fret and its pitch. The pitch is written as the track shows it, for
 * guitars usually an octave higher than it sounds, and the part says how far to transpose it.
 *
 * Musical content that is not written, or only in part, is listed in `issues`, and so is what is written but
 * read back differently by Riffbook. These things are never written and never listed: colours, fonts, page and
 * system layout other than line breaks, stem directions, which bar numbers are shown, the MIDI port and the mute
 * and solo buttons of a track, the hidden tempo of 120 that alphaTab gives to a score without a tempo, and that
 * spaces in titles and names are read back as no-break spaces.
 *
 * Riffbook reads MusicXML with alphaTab. Where MusicXML has a place for something that alphaTab would read
 * back as something else, it is mostly left out. It is still written where other programs read it and alphaTab
 * reads a simpler form of it, such as D.S. for D.S. al Coda or C for C/G.
 */
import type { model } from '@coderline/alphatab';

export type MusicXmlIssueKind =
  /** A note or tie that is missing or changed, for example written without its string and fret or at another pitch. */
  | 'note'
  /** A playing technique that is left out or simplified. */
  | 'technique'
  /** Something that is only heard. */
  | 'playback'
  /** Something about how the score is shown. */
  | 'layout'
  /** Titles, names and other text. */
  | 'text';

export interface MusicXmlIssue {
  kind: MusicXmlIssueKind;
  message: string;
  /** 0-based index of the track, or null if this is about the whole score. */
  track: number | null;
  /** 1-based position of the first bar this happens in, or null if it is not about a bar. */
  bar: number | null;
  /** How often it happens in that track. */
  count: number;
}

export interface MusicXmlResult {
  musicXml: string;
  issues: MusicXmlIssue[];
}

/** @throws if the score has no tracks or no bars, because MusicXML cannot hold that. */
export function writeMusicXml(score: model.Score): MusicXmlResult {
  if (score.tracks.length === 0 || score.masterBars.length === 0) {
    throw new Error('A score without tracks or bars cannot be written as MusicXML.');
  }
  return new ScoreWriter(score).write();
}

// XML

/** Finished markup. Plain strings are always escaped, so text from a score cannot become markup. */
interface Markup {
  readonly markup: string;
}
type Content = Markup | string | number | false | null | undefined;
type Attributes = Record<string, string | number | false | undefined>;

const unwritable = '\uFFFD';
/** The same character as a reference, which tells it apart from one that is in the score itself. */
const unwritableReference = '&#xFFFD;';

function escapeXml(text: string): string {
  return (
    text
      .replace(/\r\n?/g, '\n')
      .replaceAll('&', '&amp;')
      // Characters that XML 1.0 does not allow, and halves of characters.
      // eslint-disable-next-line no-control-regex
      .replace(/[\0-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF\p{Surrogate}]/gu, unwritableReference)
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
  );
}

function element(name: string, attributes: Attributes = {}, ...content: Content[]): Markup {
  let open = name;
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === false) continue;
    open += ` ${key}="${escapeXml(String(value)).replaceAll('\n', '&#10;').replaceAll('\t', '&#9;')}"`;
  }
  const parts = content.filter((part) => part !== false && part !== null && part !== undefined);
  if (parts.length === 0) return { markup: `<${open}/>` };
  const hasElements = parts.some((part) => typeof part === 'object');
  const inner = parts.map((part) => (typeof part === 'object' ? part.markup : escapeXml(String(part))));
  return { markup: hasElements ? `<${open}>\n${inner.join('\n')}\n</${name}>` : `<${open}>${inner.join('')}</${name}>` };
}

/** An element with only text in it, or nothing if there is no text. */
const textElement = (name: string, text: string, attributes: Attributes = {}) =>
  text.trim() === '' ? null : element(name, attributes, text);

// Tables. The keys are the values of alphaTab's enums.

const noteTypes: Record<model.Duration, string> = {
  [-4]: 'long',
  [-2]: 'breve',
  1: 'whole',
  2: 'half',
  4: 'quarter',
  8: 'eighth',
  16: '16th',
  32: '32nd',
  64: '64th',
  128: '128th',
  256: '256th',
};

const clefs: Record<model.Clef, [sign: string, line: number | null]> = {
  0: ['percussion', null],
  1: ['C', 3],
  2: ['C', 4],
  3: ['F', 4],
  4: ['G', 2],
};

/** In key order, for counting staff positions. */
const stepOrder = 'CDEFGAB';

/** How many octaves the notes sound above where they are shown. */
const ottavas: Record<model.Ottavia, number> = { 0: 2, 1: 1, 2: 0, 3: -1, 4: -2 };

const barStyles: Record<model.BarLineStyle, string | null> = {
  0: null,
  1: 'dashed',
  2: 'dotted',
  3: 'heavy',
  4: 'heavy-heavy',
  5: 'heavy-light',
  6: 'light-heavy',
  7: 'light-light',
  8: 'none',
  9: 'regular',
  10: 'short',
  11: 'tick',
};

const dynamics: Record<model.DynamicValue, string> = {
  0: 'ppp',
  1: 'pp',
  2: 'p',
  3: 'mp',
  4: 'mf',
  5: 'f',
  6: 'ff',
  7: 'fff',
  8: 'pppp',
  9: 'ppppp',
  10: 'pppppp',
  11: 'ffff',
  12: 'fffff',
  13: 'ffffff',
  14: 'sf',
  15: 'sfp',
  16: 'sfpp',
  17: 'fp',
  18: 'rf',
  19: 'rfz',
  20: 'sfz',
  21: 'sffz',
  22: 'fz',
  23: 'n',
  24: 'pf',
  25: 'sfzp',
};

/** What alphaTab assumes without a mark: f. */
const defaultDynamics: model.DynamicValue = 5;

const swings: Record<model.TripletFeel, [first: number, second: number, type: string] | null> = {
  0: null,
  1: [2, 1, '16th'],
  2: [2, 1, 'eighth'],
  3: [3, 1, '16th'],
  4: [3, 1, 'eighth'],
  5: [1, 3, '16th'],
  6: [1, 3, 'eighth'],
};

interface Jump {
  /** Printed as a sign, or as these words. */
  shown: 'segno' | 'coda' | { words: string };
  sound: Attributes;
  /** Jumps are taken at the end of their bar, and the signs they lead to are at the start of theirs. */
  atEnd: boolean;
  /** What is listed if alphaTab reads it back as another jump. */
  issue?: string;
}

const simplerJump = (name: string, readAs: string) => `${name} is written, but Riffbook reads it back as ${readAs}.`;
/** alphaTab does not know these words as a jump, and also shows them as text. */
const simplerJumpAndText = (name: string, readAs: string) => simplerJump(name, `${readAs} and a text`);

const dalSegno = (words: string, segno: string, issue?: string): Jump => ({
  shown: { words },
  sound: { dalsegno: segno },
  atEnd: true,
  issue,
});
const daCapo = (words: string, issue?: string): Jump => ({
  shown: { words },
  sound: { dacapo: 'yes' },
  atEnd: true,
  issue,
});

const jumps: Record<model.Direction, Jump> = {
  0: { shown: { words: 'Fine' }, sound: { fine: 'yes' }, atEnd: true },
  1: { shown: 'segno', sound: { segno: 'segno' }, atEnd: false },
  2: { shown: 'segno', sound: { segno: 'segno2' }, atEnd: false, issue: simplerJump('A second segno', 'the first segno') },
  3: { shown: 'coda', sound: { coda: 'coda' }, atEnd: false },
  4: { shown: 'coda', sound: { coda: 'coda2' }, atEnd: false, issue: simplerJump('A second coda', 'the first coda') },
  5: daCapo('D.C.'),
  6: daCapo('D.C. al Coda', simplerJump('D.C. al Coda', 'D.C.')),
  7: daCapo('D.C. al Double Coda', simplerJumpAndText('D.C. al Double Coda', 'D.C.')),
  8: daCapo('D.C. al Fine', simplerJump('D.C. al Fine', 'D.C.')),
  9: dalSegno('D.S.', 'segno'),
  10: dalSegno('D.S. al Coda', 'segno', simplerJump('D.S. al Coda', 'D.S.')),
  11: dalSegno('D.S. al Double Coda', 'segno', simplerJumpAndText('D.S. al Double Coda', 'D.S.')),
  12: dalSegno('D.S. al Fine', 'segno', simplerJump('D.S. al Fine', 'D.S.')),
  13: dalSegno('D.S.S.', 'segno2', simplerJumpAndText('D.S.S.', 'D.S.')),
  14: dalSegno('D.S.S. al Coda', 'segno2', simplerJumpAndText('D.S.S. al Coda', 'D.S.')),
  15: dalSegno('D.S.S. al Double Coda', 'segno2', simplerJumpAndText('D.S.S. al Double Coda', 'D.S.')),
  16: dalSegno('D.S.S. al Fine', 'segno2', simplerJumpAndText('D.S.S. al Fine', 'D.S.')),
  17: { shown: { words: 'To Coda' }, sound: { tocoda: 'coda' }, atEnd: true },
  18: { shown: { words: 'To Double Coda' }, sound: { tocoda: 'coda2' }, atEnd: true, issue: simplerJumpAndText('To Double Coda', 'To Coda') },
};

const fermatas: Record<model.FermataType, string> = { 0: 'angled', 1: 'normal', 2: 'square' };

const accents: Record<model.AccentuationType, string | null> = {
  0: null,
  1: 'accent',
  2: 'strong-accent',
  3: 'tenuto',
};

const ornaments: Record<model.NoteOrnament, string | null> = {
  0: null,
  1: 'inverted-turn',
  2: 'turn',
  3: 'inverted-mordent',
  4: 'mordent',
};

/** Slides without a second note. */
const slidesIn: Record<model.SlideInType, string | null> = { 0: null, 1: 'scoop', 2: 'plop' };
const slidesOut: Record<model.SlideOutType, 'shift' | 'legato' | 'doit' | 'falloff' | 'pick' | null> = {
  0: null,
  1: 'shift',
  2: 'legato',
  3: 'doit',
  4: 'falloff',
  5: 'pick',
  6: 'pick',
};

const harmonics: Record<model.HarmonicType, string | null> = {
  0: null,
  1: 'natural',
  2: 'artificial',
  3: 'pinch',
  4: 'tapped',
  5: 'semi',
  6: 'feedback',
};

const frettingFingers: Record<model.Fingers, string | null> = {
  [-2]: null,
  [-1]: '0',
  0: 'T',
  1: '1',
  2: '2',
  3: '3',
  4: '4',
};
/** Keyboard players count from the thumb. */
const keyboardFingers: Record<model.Fingers, string | null> = {
  [-2]: null,
  [-1]: '0',
  0: '1',
  1: '2',
  2: '3',
  3: '4',
  4: '5',
};
/** The MIDI programs whose fingers alphaTab reads and shows like those of a piano. */
const isKeyboard = (program: number) => program <= 7 || (program >= 16 && program <= 23);
const pluckingFingers: Record<model.Fingers, string | null> = {
  [-2]: null,
  [-1]: '0',
  0: 'p',
  1: 'i',
  2: 'm',
  3: 'a',
  4: 'c',
};

const chordKinds = new Map([
  ['', 'major'],
  ['maj', 'major'],
  ['M', 'major'],
  ['m', 'minor'],
  ['min', 'minor'],
  ['-', 'minor'],
  ['+', 'augmented'],
  ['aug', 'augmented'],
  ['dim', 'diminished'],
  ['7', 'dominant'],
  ['maj7', 'major-seventh'],
  ['M7', 'major-seventh'],
  ['m7', 'minor-seventh'],
  ['min7', 'minor-seventh'],
  ['dim7', 'diminished-seventh'],
  ['m7b5', 'half-diminished'],
  ['6', 'major-sixth'],
  ['m6', 'minor-sixth'],
  ['9', 'dominant-ninth'],
  ['maj9', 'major-ninth'],
  ['m9', 'minor-ninth'],
  ['11', 'dominant-11th'],
  ['m11', 'minor-11th'],
  ['13', 'dominant-13th'],
  ['m13', 'minor-13th'],
  ['sus2', 'suspended-second'],
  ['sus4', 'suspended-fourth'],
  ['5', 'power'],
]);

/** General MIDI drum sounds: name, and where and how they are usually drawn. */
const drums: Record<number, [name: string, step: string, octave: number, notehead?: string]> = {
  35: ['Acoustic Bass Drum', 'E', 4],
  36: ['Bass Drum', 'F', 4],
  37: ['Side Stick', 'C', 5, 'x'],
  38: ['Snare Drum', 'C', 5],
  40: ['Electric Snare', 'C', 5],
  41: ['Low Floor Tom', 'G', 4],
  42: ['Closed Hi-Hat', 'G', 5, 'x'],
  43: ['High Floor Tom', 'A', 4],
  44: ['Pedal Hi-Hat', 'D', 4, 'x'],
  45: ['Low Tom', 'B', 4],
  46: ['Open Hi-Hat', 'G', 5, 'x'],
  47: ['Low-Mid Tom', 'D', 5],
  48: ['Hi-Mid Tom', 'D', 5],
  49: ['Crash Cymbal 1', 'A', 5, 'x'],
  50: ['High Tom', 'E', 5],
  51: ['Ride Cymbal 1', 'F', 5, 'x'],
  52: ['Chinese Cymbal', 'C', 6, 'x'],
  53: ['Ride Bell', 'F', 5, 'diamond'],
  55: ['Splash Cymbal', 'B', 5, 'x'],
  56: ['Cowbell', 'E', 5, 'triangle'],
  57: ['Crash Cymbal 2', 'B', 5, 'x'],
  59: ['Ride Cymbal 2', 'F', 5, 'x'],
};

/** The note heads of the table above as alphaTab's numbers for them. */
const noteheadSymbols: Record<string, number> = { normal: 57508, x: 57513, triangle: 57534, diamond: 57563 };
/** The drum sounds that alphaTab itself draws like the table above. */
const usualDrums = new Set([35, 36, 37, 38, 42, 44, 48, 50, 51]);

/** The value alphaTab gives to a natural harmonic at a fret. It reads those at other frets as plain notes. */
const naturalHarmonics: Record<number, number> = {
  3: 3.2,
  4: 4,
  5: 5,
  6: 12,
  7: 7,
  8: 8.2,
  9: 9,
  10: 9.6,
  12: 12,
  14: 14.7,
  15: 14.7,
  16: 16,
  17: 17,
  19: 19,
  22: 21.7,
  23: 12,
  24: 24,
};

/** Techniques of a beat that are not written. */
const beatsLeftOut: [isUsed: (beat: model.Beat) => boolean, message: string][] = [
  [(beat) => beat.hasWhammyBar, 'Whammy bar moves are left out, because alphaTab reads them back as string bends.'],
  [(beat) => beat.vibrato !== 0, 'Vibrato with the whammy bar is left out.'],
  [(beat) => beat.brushType === 1 || beat.brushType === 2, 'The direction of a strum is left out.'],
  [(beat) => beat.hasRasgueado, 'Rasgueado patterns are left out.'],
  [(beat) => beat.slap || beat.pop, 'Slap and pop marks are left out.'],
  [(beat) => beat.deadSlapped, 'A slap on the muted strings is written as a rest.'],
  [(beat) => beat.fade !== 0, 'Fades and volume swells are left out.'],
  [(beat) => beat.wahPedal !== 0, 'Wah pedal marks are left out.'],
  // The number is alphaTab's type for grace notes that a bend starts from.
  [(beat) => beat.graceType === 3, 'Grace notes for a bend are written as normal grace notes, which changes the rhythm.'],
  [(beat) => beat.isBarre, 'Barre marks above the staff are left out.'],
  [
    (beat) => beat.tremoloPicking?.style === 1 && beat.tremoloPicking.marks !== 0,
    'The number of strokes of a buzz roll is left out.',
  ],
  [
    (beat) =>
      beat.isRest &&
      (beat.pickStroke !== 0 || beat.tap || beat.golpe !== 0 || beat.tremoloPicking !== undefined || beat.brushType >= 3),
    'Playing techniques on rests are left out.',
  ],
];

/** Techniques of a note that are not written, or that are read back differently. */
const notesLeftOut: [isUsed: (note: model.Note) => boolean, message: string][] = [
  [(note) => slidesOut[note.slideOutType] === 'pick', 'Pick slides are left out.'],
  [(note) => note.isLeftHandTapped, 'Left-hand taps are left out, because alphaTab reads them back as right-hand taps.'],
  [(note) => note.vibrato === 2, 'Wide vibrato is written as normal vibrato.'],
  [(note) => note.hasBend && note.bendStyle !== 0, 'Whether a bend is gradual or fast is left out.'],
  [(note) => note.slideInType !== 0, 'Slides into a note from below or above are written, but Riffbook does not read them.'],
  [
    (note) => slidesOut[note.slideOutType] === 'doit' || slidesOut[note.slideOutType] === 'falloff',
    'Slides out of a note upwards or downwards are written, but Riffbook does not read them.',
  ],
  [
    (note) => slidesOut[note.slideOutType] === 'legato',
    'Legato slides are written, but Riffbook reads them back as shift slides with a slur.',
  ],
  [
    (note) => note.isTrill && trillStep(note) !== undefined && note.vibrato !== 0,
    'Vibrato on a trill is written, but Riffbook reads back only the trill.',
  ],
  [
    (note) =>
      note.harmonicType === 1 && note.harmonicValue !== (note.isStringed ? naturalHarmonics[note.fret] : naturalHarmonics[12]),
    'Some natural harmonics are written, but Riffbook reads them back as plain notes or as other harmonics.',
  ],
  [
    (note) => note.isDead && (note.isPercussion || !note.beat.voice.bar.staff.track.staves.some((staff) => staff.isStringed)),
    'Dead notes on a track without strings are read back as normal notes.',
  ],
];

const emptyAsRest = 'Empty beats, voices and bars are written as rests, and Riffbook reads them back as rests.';

// Small helpers

type LinkKind = 'slur' | 'slide' | 'hammer-on' | 'pull-off';

/** A mark from one note to a later one. */
interface Link {
  kind: LinkKind;
  from: model.Note;
  to: model.Note;
  /** Set when the start is written. */
  number?: number;
}

/** MusicXML numbers marks of the same kind that overlap in the file from 1 to 16. */
class Numbers {
  private readonly used = new Set<number>();

  take(): number | undefined {
    for (let number = 1; number <= 16; number++) {
      if (this.used.has(number)) continue;
      this.used.add(number);
      return number;
    }
    return undefined;
  }

  free(number: number) {
    this.used.delete(number);
  }
}

/** Ticks of a quarter note in alphaTab. */
const quarterTicks = 960;
/** Above this, some programs can no longer read note lengths. It is the limit MusicXML gives for MIDI. */
const maxDivisions = 16383;
/** Used when no allowed number fits all note lengths. Rounding errors stay below a thousandth of a beat. */
const fallbackDivisions = 10080;

const greatestCommonDivisor = (a: number, b: number): number => (b === 0 ? a : greatestCommonDivisor(b, a % b));

type Fraction = [numerator: number, denominator: number];

/** Length in quarter notes from the note value, dots and tuplet, without the rounding that alphaTab does. */
function writtenLength(beat: model.Beat): Fraction {
  let numerator = 4;
  let denominator = 1;
  if (beat.duration < 0) numerator *= -beat.duration;
  else denominator *= beat.duration;
  numerator *= 2 ** (beat.dots + 1) - 1;
  denominator *= 2 ** beat.dots;
  if (hasTuplet(beat)) {
    numerator *= beat.tupletDenominator;
    denominator *= beat.tupletNumerator;
  }
  return [numerator, denominator];
}

const hasTuplet = (beat: model.Beat) => beat.hasTuplet && beat.tupletNumerator > 0 && beat.tupletDenominator > 0;

/** The length in quarter notes, and whether the note value, dots and tuplet say the same. */
function beatLength(beat: model.Beat): { length: Fraction; isAsWritten: boolean } {
  if (beat.graceType !== 0) return { length: [0, 1], isAsWritten: true };
  const length = writtenLength(beat);
  // alphaTab sets another length for rests that fill a bar and for some notes from MusicXML files.
  if (Math.abs((length[0] / length[1]) * quarterTicks - beat.displayDuration) <= 1) return { length, isAsWritten: true };
  return { length: [Math.round(beat.displayDuration), quarterTicks], isAsWritten: false };
}

/** An empty first voice is still written, as a rest. */
const isWritten = (voice: model.Voice) =>
  voice.bar.simileMark === 0 && (voice.index === 0 || (voice.beats.length > 0 && !voice.isEmpty));

/** The bar whose notes are heard in a bar: its own, or those of the bar it repeats. Null if there is none to repeat. */
function heardBar(bar: model.Bar): model.Bar | null {
  if (bar.simileMark === 0) return bar;
  const repeated = bar.staff.bars[bar.index - (bar.simileMark === 1 ? 1 : 2)];
  return repeated ? heardBar(repeated) : null;
}

/** The notes of a bar with their places and marks, to compare two bars. Marks over a bar line do not count. */
function notesText(bar: model.Bar): string {
  const beatIndex = ({ voice, index }: model.Beat) => voice.beats.slice(0, index).filter((beat) => !beat.isEmpty).length;
  const placeInBar = (note: model.Note | null) =>
    note?.beat.voice.bar === bar && [note.beat.voice.index, beatIndex(note.beat), note.realValue, note.string];
  const noteText = (note: model.Note) => {
    const slide = slidesOut[note.slideOutType];
    const target = placeInBar(note.slideTarget);
    return JSON.stringify([
      note.realValue,
      note.string,
      note.isTieDestination && placeInBar(note.tieOrigin),
      placeInBar(note.slurDestination),
      note.isHammerPullOrigin && placeInBar(note.hammerPullDestination),
      slide === 'shift' || slide === 'legato' ? (target ? [slide, target] : null) : slide,
      note.slideInType,
      note.hasBend && note.bendPoints?.map(({ offset, value }) => [offset, value]),
      note.hasBend && note.bendStyle,
      note.isDead,
      note.isGhost,
      note.isPalmMute,
      note.isLetRing,
      note.isStaccato,
      note.isLeftHandTapped,
      note.isVisible,
      note.accentuated,
      note.vibrato,
      note.harmonicType,
      note.harmonicValue,
      note.ornament,
      note.isTrill && note.trillValue,
      note.leftHandFinger,
      note.rightHandFinger,
      note.durationPercent,
    ]);
  };
  const beatText = (beat: model.Beat) =>
    JSON.stringify([
      beat.voice.index,
      Math.round(beat.displayStart),
      Math.round(beat.displayDuration),
      beat.graceType,
      beat.dynamics,
      beat.crescendo,
      beat.ottava,
      beat.brushType,
      beat.pickStroke,
      beat.tap,
      beat.golpe,
      beat.tremoloPicking && [beat.tremoloPicking.style, beat.tremoloPicking.marks],
      beat.isLegatoOrigin && beat.nextBeat?.voice.bar === bar,
      beatsLeftOut.map(([isUsed]) => isUsed(beat)),
      beat.notes.map(noteText).sort(),
    ]);
  return bar.voices
    .flatMap(({ beats }) => beats.filter(({ notes }) => notes.length > 0).map(beatText))
    .join('\n');
}

/** Whether a tie, slide, hammer-on, pull-off or slur connects a note of a bar with another bar. */
const hasLinkOverBarLine = (bar: model.Bar) =>
  bar.voices.some(({ beats }) =>
    beats.some(
      (beat) =>
        (beat.isLegatoOrigin && beat.nextBeat && beat.nextBeat.voice.bar !== bar) ||
        (beat.isLegatoDestination && beat.previousBeat && beat.previousBeat.voice.bar !== bar) ||
        beat.notes.some((note) =>
          [
            note.tieOrigin,
            note.tieDestination,
            note.slideOrigin,
            note.slideTarget,
            note.hammerPullOrigin,
            note.hammerPullDestination,
            note.slurOrigin,
            note.slurDestination,
          ].some((other) => other && other.beat.voice.bar !== bar),
        ),
    ),
  );

/** Whether a beat directly follows another one. Grace notes in between do not count, unless it starts at one. */
function isNextBeat(first: model.Beat, second: model.Beat): boolean {
  let previous = second.previousBeat;
  if (first.graceType === 0) {
    if (second.graceType !== 0) return false;
    while (previous && previous.graceType !== 0) previous = previous.previousBeat;
  }
  return previous === first;
}

const timeText = (bar: model.MasterBar) =>
  `${bar.timeSignatureNumerator}/${bar.timeSignatureDenominator} ${bar.timeSignatureCommon}`;

const hasPitch = (note: model.Note) => note.isPercussion || note.isStringed || note.isPiano;

const isDrum = (note: model.Note) => note.isPercussion;

/** The interval of a trill, or undefined if MusicXML has none for it. */
const trillStep = (note: model.Note): string | undefined =>
  ['unison', 'half', 'whole'][note.trillValue - note.calculateRealValue(false, false)];

const hasSoundChange = ({ automations, voice }: model.Beat) => {
  const { program } = voice.bar.staff.track.playbackInfo;
  // The numbers are alphaTab's types for the volume, instrument, balance and bank.
  return automations.some(({ type, value }) => [1, 3, 5].includes(type) || (type === 2 && value !== program));
};

/** The notes of a beat in the order of their strings. */
const chordNotes = (beat: model.Beat) => {
  const stringOf = (note: model.Note) => (note.isStringed && !isDrum(note) ? note.string : 0);
  return beat.notes.toSorted((a, b) => stringOf(a) - stringOf(b));
};

/** The pitch of a note without its harmonic. For strings, the pitch of the fret. */
const plainPitch = (note: model.Note) =>
  note.isStringed ? note.calculateRealValue(false, false) : note.realValueWithoutHarmonic;

const drumPlace = (note: model.Note) => drums[note.realValue] ?? (['', 'C', 5] as const);

const range = (length: number) => Array.from({ length }, (_, index) => index);

const naturals = [
  ['C', 0],
  ['D', 2],
  ['E', 4],
  ['F', 5],
  ['G', 7],
  ['A', 9],
  ['B', 11],
] as const;
const naturalTones: Record<string, number> = Object.fromEntries(naturals);
/** Steps in the order in which key signatures add sharps. Flats are added in the opposite order. */
const sharpOrder = 'FCGDAEB';

const forcedAlters: Record<model.NoteAccidentalMode, number | null> = { 0: null, 1: null, 2: 0, 3: 1, 4: 2, 5: -1, 6: -2 };

/** Spells a MIDI pitch, rounded to a semitone: as asked for, else as in the key, else with the accidentals the key leans to. */
function spell(exactPitch: number, fifths: number, mode: model.NoteAccidentalMode = 0) {
  const pitch = Math.round(exactPitch);
  const candidate = (alter: number) => {
    const natural = naturals.find(([, tone]) => tone === (((pitch - alter) % 12) + 12) % 12);
    return natural && { step: natural[0], alter, octave: Math.floor((pitch - alter) / 12) - 1 };
  };
  const inKey = ({ step, alter }: { step: string; alter: number }) => {
    const position = sharpOrder.indexOf(step);
    return alter === (fifths > position ? 1 : fifths < position - 6 ? -1 : 0);
  };
  const forced = forcedAlters[mode];
  const lean = fifths < 0 ? -1 : 1;
  const candidates = [0, lean, -lean].map(candidate).filter((spelling) => spelling !== undefined);
  return (forced === null ? undefined : candidate(forced)) ?? candidates.find(inKey) ?? candidates[0];
}

/** The steps of a bend in quarter tones: how far it goes up or down each time it changes direction. */
function bendSteps(points: model.BendPoint[]): number[] {
  const steps: number[] = [];
  for (let index = 1; index < points.length; index++) {
    const step = points[index].value - points[index - 1].value;
    if (step === 0) continue;
    const last = steps.length - 1;
    if (last >= 0 && Math.sign(steps[last]) === Math.sign(step)) steps[last] += step;
    else steps.push(step);
  }
  return steps;
}

// Writing

class ScoreWriter {
  private readonly issues = new Map<string, MusicXmlIssue>();

  constructor(private readonly score: model.Score) {}

  write(): MusicXmlResult {
    const { score } = this;
    const parts = score.tracks.map((track) => new PartWriter(track, this.report));
    this.reportTexts();
    this.reportChannels();
    const document = element(
      'score-partwise',
      { version: '4.0' },
      score.title.trim() !== '' && element('work', {}, element('work-title', {}, score.title)),
      textElement('movement-title', score.subTitle),
      this.identification(),
      element('part-list', {}, ...parts.map((part) => part.scorePart())),
      ...parts.map((part) => part.part()),
    ).markup;
    if (score.backingTrack || score.masterBars.some((bar) => bar.syncPoints?.length)) {
      this.report('playback', 'The backing track and its sync points are left out.', null);
    }
    if (document.includes(unwritableReference)) {
      this.report('text', `Characters that XML does not allow are written as ${unwritable}.`, null);
    }
    return {
      musicXml:
        '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" ' +
        `"http://www.musicxml.org/dtds/partwise.dtd">\n${document}\n`,
      issues: [...this.issues.values()],
    };
  }

  private readonly report: Report = (kind, message, track, bar = null) => {
    const key = `${track}:${message}`;
    const known = this.issues.get(key);
    if (known) known.count++;
    else this.issues.set(key, { kind, message, track, bar: bar === null ? null : bar + 1, count: 1 });
  };

  private reportTexts() {
    const { score } = this;
    if (score.title.trim() === '' && score.subTitle.trim() !== '') {
      this.report('text', 'A subtitle without a title is written, but Riffbook reads it back as the title.', null);
    }
    if (score.album.trim() !== '') {
      this.report('text', 'The album is written, but Riffbook does not read it.', null);
    }
    if (score.instructions.trim() !== '') {
      this.report('text', 'The instructions are written, but Riffbook does not read them.', null);
    }
    const names = score.tracks.flatMap(({ name, shortName }) => [name.trim(), shortName]);
    const texts = [score.title, score.subTitle, score.artist, score.music, score.words, score.notices, ...names];
    if (texts.some((text) => text.trim() !== '' && /[\r\n\t]/.test(text))) {
      this.report('text', 'Line breaks and tabs in titles, names and notices are read back as spaces.', null);
    }
  }

  /** alphaTab reads one channel per track, and moves it and the one for effects to the next free ones. */
  private reportChannels() {
    const drumChannel = 9;
    const used = new Set([drumChannel]);
    const nextFree = (channel: number) => {
      while (used.has(channel)) channel++;
      used.add(channel);
      return channel;
    };
    for (const { index, staves, playbackInfo } of this.score.tracks) {
      const { primaryChannel: primary, secondaryChannel: secondary } = playbackInfo;
      const written = primary >= 0 && primary < 16 ? primary : 0;
      const isDrumTrack = written === drumChannel || (staves.length === 1 && staves[0].isPercussion);
      const read = isDrumTrack ? [drumChannel, drumChannel] : [nextFree(written), nextFree(written)];
      if (read[0] !== primary || read[1] !== secondary) {
        this.report('playback', 'The MIDI channels of a track are read back as other channels.', index);
      }
    }
  }

  private identification() {
    const { score } = this;
    if (score.music.trim() !== '') {
      this.report('text', 'The composer is written, but Riffbook does not read it as the composer.', null);
    }
    const others = [
      textElement('miscellaneous-field', score.album, { name: 'album' }),
      textElement('miscellaneous-field', score.instructions, { name: 'instructions' }),
    ].filter((field) => field !== null);
    return element(
      'identification',
      {},
      textElement('creator', score.music, { type: 'composer' }),
      // MusicXML has no agreed type for performers. alphaTab reads the last composer or creator without a type as
      // the artist, so the artist comes after the composer.
      score.artist !== score.music && textElement('creator', score.artist),
      textElement('creator', score.words, { type: 'lyricist' }),
      textElement('rights', score.copyright),
      element(
        'encoding',
        {},
        textElement('encoder', score.tab),
        element('software', {}, 'Riffbook'),
        textElement('encoding-description', score.notices),
      ),
      others.length > 0 && element('miscellaneous', {}, ...others),
    );
  }
}

type Report = (kind: MusicXmlIssueKind, message: string, track: number | null, bar?: number | null) => void;

class PartWriter {
  private readonly id: string;
  private readonly bars: model.MasterBar[];
  private readonly staves: model.Staff[];
  /** Written notes in the order of the file. */
  private readonly order = new Map<model.Note, number>();
  /** Notes that are written with a tie to the note before. */
  private readonly tied = new Set<model.Note>();
  private readonly linksFrom = new Map<model.Note, Link[]>();
  private readonly linksTo = new Map<model.Note, Link[]>();
  private readonly numbers = {
    slur: new Numbers(),
    slide: new Numbers(),
    'hammer-on': new Numbers(),
    'pull-off': new Numbers(),
    wedge: new Numbers(),
    'octave-shift': new Numbers(),
  };
  /** Open wedges and octave shifts, by kind and voice. */
  private readonly spans = new Map<string, number>();
  /** Beats with a dynamics mark, by the index of the bar they are written in. */
  private readonly beatsWithDynamics = new Map<number, Set<model.Beat>>();
  /** Index of the bar being written. */
  private barIndex = 0;
  /** Whether it is written with the notes of an earlier bar, which it repeats. */
  private isRepeating = false;
  /** Numbers of the lyrics lines written so far. */
  private readonly lyricsLines = new Set<number>();
  /** MIDI numbers of the drums used, with the key where each comes first. */
  private readonly drums = new Map<number, model.KeySignature>();
  private readonly divisions: number;

  constructor(
    private readonly track: model.Track,
    private readonly reportIssue: Report,
  ) {
    this.id = `P${track.index + 1}`;
    this.bars = track.score.masterBars;
    this.staves = track.staves;
    this.collectNotes();
    this.collectTies();
    this.collectLinks();
    this.divisions = this.findDivisions();
    this.collectDynamics();
  }

  private report(kind: MusicXmlIssueKind, message: string, bar: number | null = null) {
    // What happens in a repeated bar is listed for the bar that it is in.
    if (this.isRepeating) return;
    this.reportIssue(kind, message, this.track.index, bar);
  }

  /** Lists something that depends on the bar being written, even if its notes are those of an earlier bar. */
  private reportHere(kind: MusicXmlIssueKind, message: string) {
    this.reportIssue(kind, message, this.track.index, this.barIndex);
  }

  private reportBeat(kind: MusicXmlIssueKind, message: string, beat: model.Beat) {
    this.report(kind, message, beat.voice.bar.index);
  }

  // Preparation

  private *beats(): Generator<model.Beat> {
    for (const { index } of this.bars) {
      for (const staff of this.staves) {
        for (const voice of staff.bars[index]?.voices ?? []) if (isWritten(voice)) yield* voice.beats;
      }
    }
  }

  /** The bar with the notes to write in a bar of a staff, or undefined if there are none. */
  private contentOf(staff: model.Staff, index: number): model.Bar | undefined {
    const own = staff.bars[index];
    const heard = own && heardBar(own);
    if (!heard) return undefined;
    // Notes of a longer or shorter bar would not fit.
    const [[a, b], [c, d]] = [index, heard.index].map((bar) => this.barLength(this.bars[bar]));
    return a * d === b * c ? heard : undefined;
  }

  private collectNotes() {
    for (const beat of this.beats()) {
      for (const note of chordNotes(beat)) {
        if (!hasPitch(note) || (isDrum(note) && !(note.realValue >= 0 && note.realValue <= 127))) {
          this.reportBeat('note', 'A note without a pitch is left out.', beat);
          continue;
        }
        this.order.set(note, this.order.size);
        if (isDrum(note) && !this.drums.has(note.realValue)) {
          this.drums.set(note.realValue, beat.voice.bar.keySignature);
        }
      }
    }
  }

  private isBefore(from: model.Note, to: model.Note) {
    const start = this.order.get(from);
    const end = this.order.get(to);
    return start !== undefined && end !== undefined && start < end;
  }

  private isTie(from: model.Note, to: model.Note) {
    return this.isBefore(from, to) && isNextBeat(from.beat, to.beat);
  }

  /** Finds the ties to write. alphaTab pairs their ends by voice and pitch only, so those it would mix up are left out. */
  private collectTies() {
    const written = new Map<string, { from: model.Note; to: model.Note }[]>();
    for (const to of this.order.keys()) {
      if (!to.isTieDestination) continue;
      const from = to.tieOrigin;
      if (!from || from.tieDestination !== to || !this.isTie(from, to)) {
        this.reportBeat('note', 'A tie to a note that does not come right after the first one is left out.', to.beat);
        continue;
      }
      if (isDrum(to) && from.realValue !== to.realValue) {
        this.reportBeat('note', 'A tie between two different drums is left out.', to.beat);
        continue;
      }
      const { voice } = to.beat;
      const [, step, octave] = drumPlace(to);
      const pitch = isDrum(to) ? `${step}${octave}` : plainPitch(to);
      const key = `${voice.bar.staff.index} ${voice.index} ${pitch}`;
      const others = written.get(key) ?? [];
      const isMixedUp = others.some(
        (other) => this.isBefore(from, other.to) && (from.beat !== other.from.beat || this.isBefore(from, other.from)),
      );
      if (isMixedUp) {
        this.reportBeat('note', 'A tie is left out where Riffbook would mix it up with one of the same pitch on another string.', to.beat);
        continue;
      }
      this.tied.add(to);
      written.set(key, [...others.filter((other) => this.isBefore(from, other.to)), { from, to }]);
    }
  }

  private addLink(kind: LinkKind, from: model.Note, to: model.Note) {
    if (!this.isBefore(from, to)) {
      this.reportBeat('technique', 'A slur, slide or hammer-on to a note that is not later in its part is left out.', from.beat);
      return;
    }
    const links = this.linksFrom.get(from) ?? [];
    if (links.some((link) => link.kind === kind && link.to === to)) return;
    const link: Link = { kind, from, to };
    this.linksFrom.set(from, [...links, link]);
    this.linksTo.set(to, [...(this.linksTo.get(to) ?? []), link]);
  }

  private collectLinks() {
    for (const note of this.order.keys()) {
      if (note.slurDestination) this.addLink('slur', note, note.slurDestination);
      const { hammerPullDestination: target } = note;
      if (note.isHammerPullOrigin && target) {
        this.addLink(target.realValue < note.realValue ? 'pull-off' : 'hammer-on', note, target);
        // Programs that do not know hammer-ons still show the slur that is written with them.
        this.addLink('slur', note, target);
      }
      const slide = slidesOut[note.slideOutType];
      if ((slide === 'shift' || slide === 'legato') && note.slideTarget) {
        this.addLink('slide', note, note.slideTarget);
        // The slur is what tells a legato slide from a shift slide.
        if (slide === 'legato') this.addLink('slur', note, note.slideTarget);
      }
      this.reportSlur(note);
    }
    // A slur over whole beats goes from the first of them to the one after the last.
    for (const beat of this.beats()) {
      if (!beat.isLegatoOrigin || beat.isLegatoDestination) continue;
      let last: model.Beat | null = beat;
      while (last?.isLegatoOrigin) last = last.nextBeat;
      const [from, to] = [beat, last].map((end) => end?.notes.find((note) => this.order.has(note)));
      if (from && to) {
        this.addLink('slur', from, to);
        this.reportBeat('technique', 'A slur over whole beats is read back as a slur between two notes.', beat);
      } else this.reportBeat('technique', 'A slur that starts or ends at a rest is left out.', beat);
    }
  }

  /** alphaTab reads one slur from a note, and none if it goes along with a hammer-on to the next beat. */
  private reportSlur(note: model.Note) {
    let next = note.beat.nextBeat;
    while (next && next.graceType !== 0) next = next.nextBeat;
    const slurs = (this.linksFrom.get(note) ?? []).filter(
      ({ kind, to }) =>
        kind === 'slur' && !(note.isHammerPullOrigin && to.string === note.string && to.beat === next),
    );
    const legatoTarget = slidesOut[note.slideOutType] === 'legato' ? note.slideTarget : null;
    const expected = note.slurDestination ?? legatoTarget;
    if ((slurs.at(-1)?.to ?? null) !== expected && (expected === null || this.isBefore(note, expected))) {
      this.reportBeat('technique', 'Some slurs from notes with a hammer-on, pull-off or slide are read back differently.', note.beat);
    }
  }

  private findDivisions(): number {
    let divisions = 1;
    const fit = ([numerator, denominator]: Fraction) => {
      const needed = denominator / greatestCommonDivisor(numerator, denominator);
      divisions = (divisions / greatestCommonDivisor(divisions, needed)) * needed;
      return divisions <= maxDivisions;
    };
    for (const bar of this.bars) if (!fit(this.barLength(bar))) return fallbackDivisions;
    for (const beat of this.beats()) if (!fit(beatLength(beat).length)) return fallbackDivisions;
    return divisions;
  }

  private barLength(bar: model.MasterBar): Fraction {
    if (bar.isAnacrusis) return [Math.round(bar.calculateDuration()), quarterTicks];
    return [bar.timeSignatureNumerator * 4, bar.timeSignatureDenominator];
  }

  private toDivisions([numerator, denominator]: Fraction) {
    return Math.round((numerator / denominator) * this.divisions);
  }

  /**
   * Finds the beats that need a dynamics mark. alphaTab applies a mark to all voices and staves of the part from
   * its position on. Of marks at one position, the last one on the own staff counts, or else the last one of all.
   */
  private collectDynamics() {
    const areTicksExact = (quarterTicks * 2 ** 14) % this.divisions === 0;
    const inEffect = new Map<model.Staff, model.DynamicValue | null>();
    for (const { index } of this.bars) {
      const beatsAt = new Map<number, model.Beat[]>();
      const marked = new Set<model.Beat>();
      this.beatsWithDynamics.set(index, marked);
      for (const staff of this.staves) {
        for (const voice of this.contentOf(staff, index)?.voices ?? []) {
          if (!isWritten(voice)) continue;
          for (const { beat, start } of this.timedBeats(voice)) {
            if (!beat.notes.some((note) => this.order.has(note))) continue;
            beatsAt.set(start, [...(beatsAt.get(start) ?? []), beat]);
          }
        }
      }
      for (const [, beats] of [...beatsAt].sort(([a], [b]) => a - b)) {
        if (this.track.score.stylesheet.hideDynamics) {
          for (const beat of beats) {
            if (beat.dynamics !== defaultDynamics && beat.voice.bar.index === index) this.reportBeat('playback', 'Hidden dynamics are left out.', beat);
          }
          continue;
        }
        if (beats.every((beat) => inEffect.get(beat.voice.bar.staff) === beat.dynamics)) {
          // Marks that only repeat what is in effect. A bar that repeats another one shows none.
          const shown = beats.filter((beat) => beat.showDynamics && beat.voice.bar.index === index);
          // Such a mark also applies to the other staves, so it can only stand alone if they have the same dynamics.
          if (this.staves.every((staff) => shown.every((beat) => inEffect.get(staff) === beat.dynamics))) {
            for (const beat of shown) marked.add(beat);
            continue;
          }
        }
        for (const beat of beats) marked.add(beat);
        const isOneValue = beats.every((beat) => beat.dynamics === beats[0].dynamics);
        for (const staff of this.staves) {
          const last = beats.findLast((beat) => beat.voice.bar.staff === staff) ?? beats[beats.length - 1];
          // With inexact ticks, alphaTab may put marks at one position in another order.
          inEffect.set(staff, isOneValue || areTicksExact ? last.dynamics : null);
        }
      }
    }
  }

  // Part list

  scorePart() {
    const { track, id } = this;
    const { playbackInfo: playback } = track;
    const { drums: used } = this;
    const name = track.name.trim();
    const instruments = used.size === 0 ? [null] : [...used.keys()].sort((a, b) => a - b);
    const channel = playback.primaryChannel + 1;
    return element(
      'score-part',
      { id },
      element('part-name', {}, name),
      textElement('part-abbreviation', track.shortName),
      ...instruments.map((drum) =>
        element(
          'score-instrument',
          { id: this.instrumentId(drum) },
          element('instrument-name', {}, drum === null ? name : (drums[drum]?.[0] ?? `Percussion ${drum}`)),
        ),
      ),
      ...instruments.map((drum) =>
        element(
          'midi-instrument',
          { id: this.instrumentId(drum) },
          channel >= 1 && channel <= 16 && element('midi-channel', {}, channel),
          playback.bank > 0 && playback.bank < 16384 && element('midi-bank', {}, playback.bank + 1),
          playback.program >= 0 && playback.program < 128 && element('midi-program', {}, playback.program + 1),
          drum !== null && element('midi-unpitched', {}, drum + 1),
          element('volume', {}, (Math.min(Math.max(playback.volume, 0), 16) / 16) * 100),
          element('pan', {}, (Math.min(Math.max(playback.balance, 0), 16) / 16) * 180 - 90),
        ),
      ),
    );
  }

  private instrumentId(drum: number | null) {
    return drum === null ? `${this.id}-I1` : `${this.id}-D${drum}`;
  }

  // Bars

  part() {
    for (const staff of this.staves) this.reportStaff(staff);
    return element('part', { id: this.id }, ...this.bars.map((bar) => this.measure(bar)));
  }

  private reportStaff(staff: model.Staff) {
    const usedChords = new Set(staff.bars.flatMap(({ voices }) => voices.flatMap(({ beats }) => beats.map((beat) => beat.chordId))));
    if ([...(staff.chords?.keys() ?? [])].some((id) => !usedChords.has(id))) {
      this.report('layout', 'Chord diagrams that no beat uses are left out.');
    }
    if (staff.isPercussion || !staff.isStringed) {
      if (staff.showSlash || staff.showNumbered || !staff.showStandardNotation) {
        this.report('layout', 'Staves with slashes or numbers are written as standard notation.');
      }
      return;
    }
    if (staff.showStandardNotation || staff.showSlash || staff.showNumbered) {
      this.report('layout', 'Only the tablature staff is written, not the other staves that show the same notes.');
    }
    if (staff.transpositionPitch !== 0) {
      this.report('playback', 'The track plays at another pitch than its frets. The pitch of the frets is written.');
    }
  }

  private measure(bar: model.MasterBar) {
    const isFirstPart = this.track.index === 0;
    if (isFirstPart) this.reportBar(bar);
    this.reportBarLines(bar);
    return element(
      'measure',
      { number: bar.barNumberText || bar.index + 1, implicit: bar.isAnacrusis && 'yes' },
      this.track.lineBreaks?.has(bar.index) && element('print', { 'new-system': 'yes' }),
      this.startBarline(bar),
      this.attributes(bar),
      ...(isFirstPart ? this.barDirections(bar) : []),
      ...this.voices(bar),
      ...(isFirstPart ? this.jumps(bar, true) : []),
      this.endBarline(bar),
    );
  }

  private reportBar(bar: model.MasterBar) {
    if (bar.isFreeTime) this.reportIssue('layout', 'Free time is written as the time signature it has.', null, bar.index);
    for (const tempo of bar.tempoAutomations) {
      if (tempo.isLinear) this.reportIssue('playback', 'A gradual tempo change is written as a sudden one.', null, bar.index);
      if (tempo.text.trim() !== '') {
        this.reportIssue(
          'text',
          'The label of a tempo is written, but Riffbook reads it back as the text of the next beat, unless that has its own.',
          null,
          bar.index,
        );
      }
      const isDefault = bar.index === 0 && tempo.ratioPosition === 0 && tempo.value === 120;
      if (!tempo.isVisible && !isDefault) {
        this.reportIssue('layout', 'Hidden tempo marks are read back as visible ones.', null, bar.index);
      }
    }
    // The first 8 endings.
    if ((bar.alternateEndings & ~0xff) !== 0) {
      this.reportIssue('playback', 'Alternate endings above 8 are written, but Riffbook does not read them.', null, bar.index);
    }
    if (bar.section?.text.trim()) {
      this.reportIssue('text', 'The marker and the name of a section are read back as one marker.', null, bar.index);
    }
    if (bar.timeSignatureCommon && bar.previousMasterBar && timeText(bar.previousMasterBar) === timeText(bar)) {
      this.reportIssue('layout', 'The sign for common or cut time is read back for the first of its bars only.', null, bar.index);
    }
    if (bar.beamingRules) this.reportIssue('layout', 'Rules for grouping beams are left out.', null, bar.index);
    const customNumber = bar.customBarNumberText?.trim();
    if (customNumber) {
      const number = Number.parseInt(customNumber, 10);
      if (bar.isAnacrusis || (!Number.isNaN(number) && String(number) !== customNumber)) {
        this.reportIssue('text', 'Some bar numbers with letters are written, but Riffbook reads only a number.', null, bar.index);
      }
    }
  }

  private reportBarLines({ index, isRepeatStart, isRepeatEnd }: model.MasterBar) {
    const [first, ...others] = this.staves.flatMap(({ bars }) => bars[index] ?? []);
    if (!first) return;
    const { barLineLeft: left, barLineRight: right } = first;
    // The numbers are alphaTab's styles for automatic lines and for those of repeats.
    if (
      (isRepeatStart && left !== 0 && left !== 5) ||
      (isRepeatEnd && right !== 0 && right !== 6) ||
      others.some((bar) => bar.barLineLeft !== left || bar.barLineRight !== right)
    ) {
      this.report('layout', 'Bar lines that differ from a repeat sign or between staves are left out.', index);
    }
  }

  private startBarline(bar: model.MasterBar) {
    const previous = bar.previousMasterBar;
    const endings = bar.alternateEndings;
    const isEndingStart = endings !== 0 && (!previous || previous.alternateEndings !== endings || previous.isRepeatEnd);
    const style = bar.isRepeatStart ? 'heavy-light' : barStyles[this.staves[0]?.bars[bar.index]?.barLineLeft ?? 0];
    if (style === null && !isEndingStart) return null;
    return element(
      'barline',
      { location: 'left' },
      style !== null && element('bar-style', {}, style),
      isEndingStart && this.ending(endings, 'start'),
      bar.isRepeatStart && element('repeat', { direction: 'forward' }),
    );
  }

  private endBarline(bar: model.MasterBar) {
    const next = bar.nextMasterBar;
    const endings = bar.alternateEndings;
    const isEndingStop = endings !== 0 && (!next || next.alternateEndings !== endings || bar.isRepeatEnd);
    const style = bar.isRepeatEnd
      ? 'light-heavy'
      : (barStyles[this.staves[0]?.bars[bar.index]?.barLineRight ?? 0] ?? (bar.isDoubleBar ? 'light-light' : null));
    if (style === null && !isEndingStop) return null;
    return element(
      'barline',
      { location: 'right' },
      style !== null && element('bar-style', {}, style),
      isEndingStop && this.ending(endings, bar.isRepeatEnd ? 'stop' : 'discontinue'),
      bar.isRepeatEnd &&
        element('repeat', { direction: 'backward', times: bar.repeatCount !== 2 && bar.repeatCount }),
    );
  }

  private ending(endings: number, type: string) {
    const numbers = range(32).flatMap((bit) => (endings & (1 << bit) ? [bit + 1] : []));
    return element('ending', { number: numbers.join(','), type }, type === 'start' && `${numbers.join('., ')}.`);
  }

  // Attributes

  private attributes(bar: model.MasterBar) {
    const isFirst = bar.index === 0;
    const previous = isFirst ? null : bar.previousMasterBar;
    const staves = this.staves.flatMap((staff) => {
      const own = staff.bars[bar.index];
      return own ? [{ staff, bar: own, before: isFirst ? null : own.previousBar }] : [];
    });
    /** Staves are only numbered if there are several. */
    const number = (staff: model.Staff) => (this.staves.length > 1 ? staff.index + 1 : undefined);

    const keyText = (own: model.Bar) => `${own.keySignature} ${own.keySignatureType}`;
    const hasNewKey = staves.some(({ bar: own, before }) => !before || keyText(own) !== keyText(before));
    const isOneKey = new Set(staves.map(({ bar: own }) => keyText(own))).size === 1;
    const keys = !hasNewKey
      ? []
      : (isOneKey ? staves.slice(0, 1) : staves).map(({ staff, bar: own }) =>
          element(
            'key',
            { number: isOneKey ? undefined : number(staff) },
            element('fifths', {}, own.keySignature),
            element('mode', {}, own.keySignatureType === 1 ? 'minor' : 'major'),
          ),
        );

    const time =
      (!previous || timeText(previous) !== timeText(bar)) &&
      element(
        'time',
        { symbol: bar.timeSignatureCommon && (bar.timeSignatureDenominator === 2 ? 'cut' : 'common') },
        element('beats', {}, bar.timeSignatureNumerator),
        element('beat-type', {}, bar.timeSignatureDenominator),
      );

    const clefElements = staves.flatMap(({ staff, bar: own, before }) => {
      if (staff.isPercussion || staff.isStringed) {
        if (before) return [];
        const sign = staff.isPercussion ? 'percussion' : 'TAB';
        return [element('clef', { number: number(staff) }, element('sign', {}, sign), sign === 'TAB' && element('line', {}, 5))];
      }
      if (before && before.clef === own.clef && before.clefOttava === own.clefOttava) return [];
      if (own.clef === 0) {
        this.report('layout', 'A percussion clef on a staff with pitches is written as a treble clef.', bar.index);
      }
      const [sign, line] = clefs[own.clef === 0 ? 4 : own.clef];
      const octaves = ottavas[own.clefOttava];
      if (octaves === 2 || (octaves === 0 && before && ottavas[before.clefOttava] !== 0)) {
        this.report('layout', 'Some octave marks of clefs are written, but Riffbook reads back another octave mark.', bar.index);
      }
      return [
        element(
          'clef',
          { number: number(staff) },
          element('sign', {}, sign),
          line !== null && element('line', {}, line),
          octaves !== 0 && element('clef-octave-change', {}, octaves),
        ),
      ];
    });

    const content = [
      isFirst && element('divisions', {}, this.divisions),
      ...keys,
      time,
      isFirst && this.staves.length > 1 && element('staves', {}, this.staves.length),
      ...clefElements,
      ...(isFirst ? staves.map(({ staff }) => this.staffDetails(staff, number(staff))) : []),
      ...(isFirst ? staves.map(({ staff }) => this.transpose(staff, number(staff))) : []),
      ...staves.flatMap(({ staff, bar: own, before }) => this.barRepeat(own, before, number(staff))),
    ].filter((part) => part !== false && part !== null);
    return content.length > 0 && element('attributes', {}, ...content);
  }

  private staffDetails(staff: model.Staff, number: number | undefined) {
    if (staff.isPercussion || !staff.isStringed) {
      const lines = staff.standardNotationLineCount;
      return lines === 5 ? null : element('staff-details', { number }, element('staff-lines', {}, lines));
    }
    // Lines are counted from the bottom, and alphaTab lists strings from the top line.
    const tunings = staff.tuning.toReversed().map((tuning, index) => {
      const { step, alter, octave } = spell(tuning, 0);
      return element(
        'staff-tuning',
        { line: index + 1 },
        element('tuning-step', {}, step),
        alter !== 0 && element('tuning-alter', {}, alter),
        element('tuning-octave', {}, Math.max(octave, 0)),
      );
    });
    return element(
      'staff-details',
      { number },
      element('staff-lines', {}, tunings.length),
      ...tunings,
      staff.capo > 0 && element('capo', {}, staff.capo),
    );
  }

  private transpose(staff: model.Staff, number: number | undefined) {
    const semitones = staff.isPercussion ? 0 : staff.displayTranspositionPitch;
    if (semitones === 0) return null;
    const octaves = Math.trunc(semitones / 12);
    return element(
      'transpose',
      { number },
      element('chromatic', {}, semitones - octaves * 12),
      octaves !== 0 && element('octave-change', {}, octaves),
    );
  }

  /** Starts and stops the signs that repeat the last one or two bars. */
  private barRepeat(bar: model.Bar, before: model.Bar | null, number: number | undefined) {
    const lengthOf = (mark: model.SimileMark) => (mark === 0 ? 0 : mark === 1 ? 1 : 2);
    const length = lengthOf(bar.simileMark);
    const lengthBefore = before ? lengthOf(before.simileMark) : 0;
    if (length === lengthBefore) return [];
    const repeat = (type: string, slashes: number, text?: number) =>
      element('measure-style', { number }, element('measure-repeat', { type, slashes }, text));
    return [lengthBefore > 0 && repeat('stop', lengthBefore), length > 0 && repeat('start', length, length)];
  }

  // Directions

  private barDirections(bar: model.MasterBar) {
    const parts: Content[] = [];
    const swing = swings[bar.tripletFeel];
    if (bar.tripletFeel !== (bar.previousMasterBar?.tripletFeel ?? 0)) {
      parts.push(
        element(
          'sound',
          {},
          element(
            'swing',
            {},
            ...(swing
              ? [element('first', {}, swing[0]), element('second', {}, swing[1]), element('swing-type', {}, swing[2])]
              : [element('straight')]),
          ),
        ),
      );
    }
    const section = [bar.section?.marker, bar.section?.text].filter((text) => text?.trim()).join(' ');
    if (section !== '') parts.push(this.direction([element('rehearsal', {}, section)], { placement: 'above' }));
    for (const tempo of bar.tempoAutomations) {
      const length = (bar.timeSignatureNumerator * 4 * this.divisions) / bar.timeSignatureDenominator;
      const offset = Number((tempo.ratioPosition * length).toFixed(4));
      parts.push(
        this.direction(
          [
            textElement('words', tempo.text),
            element(
              'metronome',
              { 'print-object': !tempo.isVisible && 'no' },
              element('beat-unit', {}, 'quarter'),
              element('per-minute', {}, tempo.value),
            ),
          ],
          { placement: 'above', offset, sound: { tempo: tempo.value } },
        ),
      );
    }
    return [...parts, ...this.jumps(bar, false)];
  }

  private jumps(bar: model.MasterBar, atEnd: boolean) {
    return [...(bar.directions ?? [])]
      .map((direction) => jumps[direction])
      .filter((jump) => jump.atEnd === atEnd)
      .map(({ shown, sound, issue }) => {
        if (issue) this.reportIssue('playback', issue, null, bar.index);
        return this.direction([typeof shown === 'string' ? element(shown) : element('words', {}, shown.words)], {
          placement: 'above',
          sound,
        });
      });
  }

  private direction(
    types: Content[],
    {
      placement,
      offset = 0,
      voice,
      staff,
      sound,
    }: { placement?: string; offset?: number; voice?: number; staff?: Content; sound?: Attributes },
  ) {
    return element(
      'direction',
      { placement },
      ...types.map((type) => type && element('direction-type', {}, type)),
      offset !== 0 && element('offset', { sound: 'yes' }, offset),
      voice !== undefined && element('voice', {}, voice),
      staff,
      sound && element('sound', sound),
    );
  }

  // Voices

  private voices(bar: model.MasterBar): Content[] {
    const parts: Content[] = [];
    this.barIndex = bar.index;
    const barLength = this.toDivisions(this.barLength(bar));
    const toTicks = (duration: number) => (duration * quarterTicks) / this.divisions;
    let position = 0;
    /** The position as alphaTab adds it up, with its rounding errors. */
    let ticks = 0;
    let voicesBefore = 0;
    let isEmpty = true;
    for (const staff of this.staves) {
      const own = staff.bars[bar.index];
      const content = this.contentOf(staff, bar.index);
      if (own && own.simileMark !== 0) {
        const ownNotes = notesText(own);
        if (ownNotes !== '' && (!content || ownNotes !== notesText(content) || hasLinkOverBarLine(own))) {
          this.report('note', 'Notes in a bar that is shown as a repeat of the bars before it are left out.', bar.index);
        }
        if (ownNotes === '' && content && notesText(content) !== '') {
          this.report('layout', 'Riffbook reads the notes of a repeated bar back too, and shows them along with the repeat sign.', bar.index);
        }
        if (!content) {
          this.report('note', 'The sign for a repeated bar is written without notes where no bar of the same length can be repeated.', bar.index);
        }
        for (const voice of own.voices) this.reportUnwrittenBeats(voice);
      }
      const isSilent = content?.isEmpty;
      if (own && own.sustainPedals.length > 0) this.report('playback', 'Sustain pedal marks are left out.', bar.index);
      this.isRepeating = content !== own;
      for (const voice of content?.voices ?? []) {
        if (!isWritten(voice) || voice.isEmpty) this.reportUnwrittenBeats(voice);
        if (!isWritten(voice)) continue;
        if (position > 0) parts.push(element('backup', {}, element('duration', {}, position)));
        ticks = Math.max(0, ticks - toTicks(position));
        if (ticks > 0) this.reportGap(voice);
        const number = voicesBefore + voice.index + 1;
        if (voice.beats.length === 0 || voice.isEmpty) {
          this.report('layout', emptyAsRest, bar.index);
          parts.push(this.barRest(number, this.staffElement(staff), barLength, !isSilent));
          position = barLength;
          ticks += toTicks(barLength);
        } else {
          position = this.voice(voice, number, parts);
          for (const { start, end } of this.timedBeats(voice)) ticks += toTicks(end - start);
        }
        isEmpty = false;
      }
      this.isRepeating = false;
      voicesBefore += Math.max(1, ...staff.bars.map(({ voices }) => voices.length));
    }
    if (isEmpty) parts.push(element('forward', {}, element('duration', {}, barLength)));
    return parts;
  }

  /** alphaTab fills even the smallest gap with a beat, and then no longer finds the ties across it. */
  private reportGap(voice: model.Voice) {
    // In a repeated bar, the ties into it are cut off anyway.
    const hasLostTie =
      !this.isRepeating &&
      voice.beats.some(({ notes }) =>
        notes.some((note) => this.tied.has(note) && note.tieOrigin?.beat.voice.bar.index !== this.barIndex),
      );
    if (hasLostTie) {
      this.reportHere('note', 'A tie into a bar is written, but Riffbook does not read it after some tuplets in an earlier voice or staff.');
    } else {
      this.reportHere('layout', 'Riffbook reads an extra empty beat after some tuplets in an earlier voice or staff.');
    }
  }

  private reportUnwrittenBeats(voice: model.Voice) {
    for (const beat of voice.beats) {
      if (beat.text?.trim() || beat.chord || beat.fermata || beat.lyrics?.some((line) => line.trim()) || hasSoundChange(beat)) {
        this.reportBeat('text', 'Text and marks on beats of an empty voice or a repeated bar are left out.', beat);
      }
    }
  }

  private staffElement(staff: model.Staff) {
    return this.staves.length > 1 && element('staff', {}, staff.index + 1);
  }

  private barRest(voice: number, staff: Content, length: number, isHidden: boolean) {
    return element(
      'note',
      { 'print-object': isHidden && 'no' },
      element('rest', { measure: 'yes' }),
      element('duration', {}, length),
      element('voice', {}, voice),
      staff,
    );
  }

  /** Adds the beats of a voice and returns its length. */
  private voice(voice: model.Voice, number: number, parts: Content[]) {
    const staff = this.staffElement(voice.bar.staff);
    let position = 0;
    for (const { beat, start, end } of this.timedBeats(voice)) {
      // alphaTab fills tiny gaps in MusicXML files with empty beats. Notes and rests cannot have a length of 0.
      if (beat.isEmpty && beat.graceType === 0 && end === start) continue;
      parts.push(...this.beatDirections(beat, number, staff));
      parts.push(...this.beat(beat, number, staff, end - start));
      parts.push(...this.spanEnds(beat, number, staff));
      position = end;
    }
    return position;
  }

  /** The beats of a voice with where they start and end in their bar, in divisions. */
  private *timedBeats(voice: model.Voice) {
    // Lengths are rounded from the start of the bar, so that rounding errors do not add up.
    let exact = 0;
    let start = 0;
    for (const beat of voice.beats) {
      const { length } = beatLength(beat);
      exact += length[0] / length[1];
      const end = Math.round(exact * this.divisions);
      yield { beat, start, end };
      start = end;
    }
  }

  private beatDirections(beat: model.Beat, voice: number, staff: Content) {
    const parts: Content[] = [];
    this.reportBeatIssues(beat);

    const wedge = beat.crescendo;
    if (wedge !== 0) {
      parts.push(
        this.startSpan('wedge', voice, staff, { type: wedge === 1 ? 'crescendo' : 'diminuendo' }, 'below'),
      );
    }
    const octaves = ottavas[beat.ottava];
    if (octaves !== 0) {
      // "down" is about how the notes are drawn: an octave lower than they sound.
      const attributes = { type: octaves > 0 ? 'down' : 'up', size: Math.abs(octaves) === 2 ? 15 : 8 };
      parts.push(this.startSpan('octave-shift', voice, staff, attributes, octaves > 0 ? 'above' : 'below'));
    }
    if (this.beatsWithDynamics.get(this.barIndex)?.has(beat)) {
      const mark = element('dynamics', {}, element(dynamics[beat.dynamics]));
      parts.push(this.direction([mark], { placement: 'below', voice, staff }));
    }
    // Text, chords, lyrics and fermatas belong to the bar they are in, not to the bars that repeat it.
    if (this.isRepeating) return parts;
    if (beat.text?.trim()) {
      parts.push(this.direction([element('words', {}, beat.text)], { placement: 'above', voice, staff }));
    }
    if (beat.chord) parts.push(this.harmony(beat.chord, beat, voice, staff));
    return parts;
  }

  private reportBeatIssues(beat: model.Beat) {
    for (const [isUsed, message] of beatsLeftOut) if (isUsed(beat)) this.reportBeat('technique', message, beat);
    if (beat.brushType !== 0 && beat.brushDuration > 0) {
      this.reportBeat('playback', 'The speed of strums and arpeggios is left out.', beat);
    }
    if (beat.beamingMode !== 0 || beat.slashed) {
      this.reportBeat('layout', 'Beams set by hand and slash notation are left out.', beat);
    }
    if (beat.showTimer) this.reportBeat('layout', 'Timers are left out.', beat);
    if (beat.isRest && !Number.isNaN(beat.restDisplayTone)) {
      this.reportBeat('layout', 'The height at which a rest is drawn is left out.', beat);
    }
    if (beat.isEmpty) this.reportBeat('layout', emptyAsRest, beat);
    if (beat.fermata && beat.fermata.length !== 0) {
      this.reportBeat('playback', 'How long a fermata lasts is left out.', beat);
    }
    if (hasSoundChange(beat)) {
      this.reportBeat('playback', 'Changes of sound, volume or balance during the track are left out.', beat);
    }
  }

  /** Whether a mark between two notes can be written: in a repeated bar, only if both are in it. */
  private isMarkKept(from: model.Note, to: model.Note) {
    if (!this.isRepeating || from.beat.voice.bar === to.beat.voice.bar) return true;
    this.reportCutMark();
    return false;
  }

  private reportCutMark() {
    this.reportHere('note', 'Ties, slurs and other marks over a bar line are cut off there in the bars that repeat it.');
  }

  private spanValue(kind: 'wedge' | 'octave-shift', beat: model.Beat) {
    return kind === 'wedge' ? beat.crescendo : ottavas[beat.ottava];
  }

  /** Starts a wedge or octave shift, unless the voice is already in it. */
  private startSpan(
    kind: 'wedge' | 'octave-shift',
    voice: number,
    staff: Content,
    attributes: Attributes,
    placement: string,
  ) {
    const key = `${kind} ${voice}`;
    if (this.spans.has(key)) return null;
    const number = this.numbers[kind].take();
    if (number === undefined) {
      this.reportHere('layout', 'More than 16 overlapping marks of one kind: some are left out.');
      return null;
    }
    this.spans.set(key, number);
    return this.direction([element(kind, { ...attributes, number })], { placement, voice, staff });
  }

  /** Ends the wedge and octave shift that the next beat of the voice is not part of. */
  private spanEnds(beat: model.Beat, voice: number, staff: Content) {
    const next = beat.nextBeat;
    // In a repeated bar, the next beat is not the one that is written next.
    const isBarEnd = this.isRepeating && next?.voice.bar !== beat.voice.bar;
    const isNextWritten =
      next !== null && isWritten(next.voice) && next.voice.bar.index <= beat.voice.bar.index + 1;
    return (['wedge', 'octave-shift'] as const).map((kind) => {
      const number = this.spans.get(`${kind} ${voice}`);
      if (number === undefined) return null;
      if (isNextWritten && this.spanValue(kind, next) === this.spanValue(kind, beat)) {
        if (!isBarEnd) return null;
        this.reportCutMark();
      }
      this.spans.delete(`${kind} ${voice}`);
      this.numbers[kind].free(number);
      const size = kind === 'octave-shift' && (Math.abs(ottavas[beat.ottava]) === 2 ? 15 : 8);
      return this.direction([element(kind, { type: 'stop', size, number })], { voice, staff });
    });
  }

  private harmony(chord: model.Chord, beat: model.Beat, voice: number, staff: Content) {
    const alterOf = (sign: string | undefined) => (!sign ? null : sign === '#' || sign === '♯' ? 1 : -1);
    const [, step, sign, kind, bassStep, bassSign] =
      /^([A-G])([#b♯♭]?)(.*?)(?:\/([A-G])([#b♯♭]?))?$/s.exec(chord.name.trim()) ?? [];
    const frame = chord.showDiagram ? this.chordFrame(chord, beat) : null;
    if (step === undefined) {
      if (frame) this.reportBeat('layout', 'The diagram of a chord whose name has no root note is left out.', beat);
      if (chord.name.trim() === '') return null;
      this.reportBeat('text', 'A chord whose name has no root note is read back as the text of its beat, in place of any other text.', beat);
      return this.direction([element('words', {}, chord.name)], { placement: 'above', voice, staff });
    }
    if (!chord.showDiagram || !chord.showName || !chord.showFingering) {
      this.reportBeat('layout', 'Hidden names, diagrams and fingerings of chords are read back as shown, and hidden diagrams as empty.', beat);
    }
    if (frame && !this.track.score.stylesheet.globalDisplayChordDiagramsInScore) {
      this.reportBeat('layout', 'Chord diagrams are read back as shown at their beats.', beat);
    }
    if (/[♯♭]/.test(`${sign}${bassSign ?? ''}`)) {
      this.reportBeat('text', 'The signs ♯ and ♭ in chord names are read back as # and b.', beat);
    }
    const alter = alterOf(sign);
    const bassAlter = alterOf(bassSign);
    if (bassStep !== undefined) {
      this.reportBeat('text', 'The bass note of chords is written, but Riffbook reads the chord back without it.', beat);
    }
    return element(
      'harmony',
      { 'print-frame': frame !== null && 'yes' },
      element(
        'root',
        {},
        element('root-step', {}, step),
        alter !== null && element('root-alter', {}, alter),
      ),
      element('kind', { text: kind || undefined }, chordKinds.get(kind) ?? 'other'),
      bassStep !== undefined &&
        element(
          'bass',
          {},
          element('bass-step', {}, bassStep),
          bassAlter !== null && element('bass-alter', {}, bassAlter),
        ),
      frame,
      staff,
    );
  }

  private chordFrame(chord: model.Chord, beat: model.Beat) {
    const played = chord.strings.flatMap((fret, index) => (fret >= 0 ? [{ string: index + 1, fret }] : []));
    if (played.length === 0) return null;
    const firstFret = Math.max(chord.firstFret, 1);
    const barres = new Map(
      chord.barreFrets.flatMap((fret) => {
        const strings = played.filter((note) => note.fret === fret).map(({ string }) => string);
        return strings.length > 1 ? [[fret, { start: Math.max(...strings), stop: Math.min(...strings) }]] : [];
      }),
    );
    if (chord.barreFrets.some((fret) => !barres.has(fret))) {
      this.reportBeat('layout', 'A barre over fewer than two strings of a chord diagram is left out.', beat);
    }
    return element(
      'frame',
      {},
      element('frame-strings', {}, chord.strings.length),
      element('frame-frets', {}, Math.max(4, ...played.map(({ fret }) => fret - firstFret + 1))),
      element('first-fret', {}, firstFret),
      ...played.toReversed().map(({ string, fret }) => {
        const barre = barres.get(fret);
        const type = barre?.start === string ? 'start' : barre?.stop === string ? 'stop' : null;
        return element(
          'frame-note',
          {},
          element('string', {}, string),
          element('fret', {}, fret),
          type && element('barre', { type }),
        );
      }),
    );
  }

  // Notes

  private beat(beat: model.Beat, voice: number, staff: Content, length: number): Content[] {
    const notes = chordNotes(beat).filter((note) => this.order.has(note));
    const { isAsWritten } = beatLength(beat);
    const isGrace = beat.graceType !== 0;
    const duration = !isGrace && element('duration', {}, length);
    // On rests that fill their bar, the note value says nothing about the length.
    const type = (notes.length > 0 || isAsWritten) && [
      element('type', {}, noteTypes[beat.duration]),
      ...range(beat.dots).map(() => element('dot')),
      hasTuplet(beat) &&
        element(
          'time-modification',
          {},
          element('actual-notes', {}, beat.tupletNumerator),
          element('normal-notes', {}, beat.tupletDenominator),
        ),
    ];
    const grace = isGrace && element('grace', { slash: beat.graceType === 2 && 'yes' });
    const lyrics = (this.isRepeating ? [] : (beat.lyrics ?? [])).map((text, line) => {
      if (text.trim() === '') return null;
      const isNewLine = !this.lyricsLines.has(line);
      this.lyricsLines.add(line);
      if (isNewLine && this.lyricsLines.size !== line + 1) {
        this.reportBeat('text', 'Lyrics are read back in another line where a later line starts before an earlier one.', beat);
      }
      return element('lyric', { number: line + 1 }, element('text', {}, text));
    });

    if (notes.length === 0) {
      const isBarRest = beat.isFullBarRest;
      const notations = this.beatNotations(beat);
      return [
        element(
          'note',
          { 'print-object': beat.isEmpty && 'no' },
          grace,
          element('rest', { measure: isBarRest && 'yes' }),
          duration,
          element('voice', {}, voice),
          ...(type || []),
          staff,
          notations.length > 0 && element('notations', {}, ...notations),
          ...lyrics,
        ),
      ];
    }
    this.reportSharedOrnaments(notes);
    return notes.map((note, index) => {
      const isTieStart =
        note.tieDestination !== null && this.tied.has(note.tieDestination) && this.isMarkKept(note, note.tieDestination);
      const isTieStop = this.tied.has(note) && note.tieOrigin !== null && this.isMarkKept(note.tieOrigin, note);
      this.reportNoteIssues(note);
      return element(
        'note',
        { 'print-object': !note.isVisible && 'no' },
        grace,
        index > 0 && element('chord'),
        isDrum(note) ? this.drumPosition(note) : this.pitch(note),
        duration,
        isTieStop && element('tie', { type: 'stop' }),
        isTieStart && element('tie', { type: 'start' }),
        isDrum(note) && element('instrument', { id: this.instrumentId(note.realValue) }),
        element('voice', {}, voice),
        ...(type || []),
        this.notehead(note),
        staff,
        this.notations(note, index === 0, isTieStart, isTieStop),
        ...(index === 0 ? lyrics : []),
        note.isPalmMute && element('play', {}, element('mute', {}, 'palm')),
      );
    });
  }

  /** alphaTab applies a trill or vibrato to all notes of its beat. */
  private reportSharedOrnaments(notes: model.Note[]) {
    const marks = notes
      .filter((note) => !isDrum(note))
      .map((note) => (note.isTrill && trillStep(note)) || (note.vibrato !== 0 && 'vibrato'));
    if (new Set(marks).size > 1) {
      this.reportBeat('technique', 'A trill or vibrato on some notes of a chord is read back on all of them.', notes[0].beat);
    }
  }

  private reportNoteIssues(note: model.Note) {
    const { staff } = note.beat.voice.bar;
    if (note.showStringNumber && !isDrum(note)) this.reportBeat('layout', 'Circled string numbers are left out.', note.beat);
    if (note.accidentalMode === 1 && !staff.isStringed && !isDrum(note)) {
      this.reportBeat('layout', 'Accidentals that are hidden by hand are read back as shown.', note.beat);
    }
    if (note.style?.noteHead !== undefined && !note.isDead && !note.isGhost && !isDrum(note)) {
      this.reportBeat('layout', 'Note heads of another shape are left out.', note.beat);
    }
    if (isDrum(note) && !this.isUsualDrum(note)) {
      this.reportBeat('layout', 'Some drum notes are written at another height or with another note head.', note.beat);
    }
    for (const [isUsed, message] of notesLeftOut) if (isUsed(note)) this.reportBeat('technique', message, note.beat);
    if (note.durationPercent !== 1) {
      this.reportBeat('playback', 'Notes that sound shorter or longer than written are written at full length.', note.beat);
    }
    if (!note.isStringed && !note.isPercussion && staff.isStringed) {
      this.reportBeat('note', 'Notes without a string and fret are written with their pitch only.', note.beat);
    }
  }

  private pitch(note: model.Note) {
    const { bar } = note.beat.voice;
    // A harmonic is marked as one, and its sounding pitch follows from that.
    let written = plainPitch(note) - bar.staff.displayTranspositionPitch;
    if (written < 12 || written > 131) {
      this.reportBeat('note', 'A pitch outside of the range of MusicXML is moved by octaves.', note.beat);
      written = (written < 12 ? 12 : 120) + (((written % 12) + 12) % 12);
    }
    if (!Number.isInteger(written)) {
      this.reportBeat('note', 'Pitches between two semitones are rounded to a semitone.', note.beat);
    }
    const { step, alter, octave } = spell(written, bar.keySignature, note.accidentalMode);
    return element(
      'pitch',
      {},
      element('step', {}, step),
      alter !== 0 && element('alter', {}, alter),
      element('octave', {}, Math.min(Math.max(octave, 0), 9)),
    );
  }

  private drumPosition(note: model.Note) {
    const [, step, octave] = drumPlace(note);
    if (!drums[note.realValue]) {
      this.reportBeat('layout', 'Less common percussion sounds are all drawn at the same height.', note.beat);
    }
    return element('unpitched', {}, element('display-step', {}, step), element('display-octave', {}, octave));
  }

  /** Whether a drum note is written as it is drawn in the track. */
  private isUsualDrum(note: model.Note) {
    const [, step, octave, shape = 'normal'] = drumPlace(note);
    // alphaTab spells the height in the key where the drum comes first, for example C as B sharp.
    if (spell(naturalTones[step], this.drums.get(note.realValue) ?? 0).step !== step) return false;
    if (!(note.percussionArticulation < this.track.percussionArticulations.length)) {
      return usualDrums.has(note.percussionArticulation);
    }
    const { staffLine, noteHeadDefault, techniqueSymbol } = this.track.percussionArticulations[note.percussionArticulation];
    // Heights are counted down from the top line, which is an F5 on a staff with five lines.
    const { standardNotationLineCount: lines } = note.beat.voice.bar.staff;
    const height = 28 + 2 * lines - (octave * 7 + stepOrder.indexOf(step));
    const symbol: number = noteHeadDefault;
    return staffLine === height && (symbol === -1 || symbol === noteheadSymbols[shape]) && Number(techniqueSymbol) <= 0;
  }

  private notehead(note: model.Note) {
    // alphaTab draws drums without a note head if the file has none.
    const shape = isDrum(note) ? (drums[note.realValue]?.[3] ?? 'normal') : note.isDead ? 'x' : undefined;
    if (shape === undefined && !note.isGhost) return null;
    return element('notehead', { parentheses: note.isGhost && 'yes' }, shape ?? 'normal');
  }

  /** Marks that belong to the whole beat and are written on its first note, or on its rest. */
  private beatNotations(beat: model.Beat): Markup[] {
    const parts: Markup[] = [];
    // Grace notes in front of or inside of a tuplet do not count towards it.
    const tuplet = hasTuplet(beat) ? beat.tupletGroup?.beats.filter((other) => other.graceType === 0) : undefined;
    if (tuplet?.[0] === beat) parts.push(element('tuplet', { type: 'start', number: 1 }));
    if (tuplet?.at(-1) === beat) parts.push(element('tuplet', { type: 'stop', number: 1 }));
    if (beat.fermata && !this.isRepeating) parts.push(element('fermata', {}, fermatas[beat.fermata.type]));
    return parts;
  }

  private notations(note: model.Note, isFirst: boolean, isTieStart: boolean, isTieStop: boolean) {
    const { beat } = note;
    const parts: Markup[] = [];
    if (isTieStop) parts.push(element('tied', { type: 'stop' }));
    if (isTieStart) parts.push(element('tied', { type: 'start' }));
    if (note.isLetRing) parts.push(element('tied', { type: 'let-ring' }));
    if (isFirst) parts.push(...this.beatNotations(beat));

    const technical: Markup[] = [];
    for (const { kind, number, from } of this.linksTo.get(note) ?? []) {
      if (number === undefined || !this.isMarkKept(from, note)) continue;
      this.numbers[kind].free(number);
      const isTechnical = kind === 'hammer-on' || kind === 'pull-off';
      (isTechnical ? technical : parts).push(element(kind, { type: 'stop', number }));
    }
    for (const link of this.linksFrom.get(note) ?? []) {
      if (!this.isMarkKept(note, link.to)) continue;
      const { kind } = link;
      const number = this.numbers[kind].take();
      link.number = number;
      if (number === undefined) {
        this.reportHere('technique', 'More than 16 overlapping marks of one kind: some are left out.');
        continue;
      }
      const attributes = { type: 'start', number };
      if (kind === 'hammer-on' || kind === 'pull-off') {
        technical.push(element(kind, attributes, kind === 'hammer-on' ? 'H' : 'P'));
      } else {
        parts.push(element(kind, { ...attributes, 'line-type': kind === 'slide' && 'solid' }));
      }
    }

    technical.push(...this.technical(note, isFirst));
    const groups: [name: string, content: Markup[]][] = [
      ['ornaments', this.ornaments(note, isFirst)],
      ['technical', technical],
      ['articulations', this.articulations(note)],
    ];
    for (const [name, content] of groups) if (content.length > 0) parts.push(element(name, {}, ...content));
    if (beat.brushType === 3 || beat.brushType === 4) {
      parts.push(element('arpeggiate', { direction: beat.brushType === 3 ? 'up' : 'down' }));
    }
    return parts.length > 0 && element('notations', {}, ...parts);
  }

  private ornaments(note: model.Note, isFirst: boolean): Markup[] {
    const parts: Markup[] = [];
    const ornament = ornaments[note.ornament];
    if (ornament !== null) parts.push(element(ornament));
    if (note.isTrill) {
      const step = trillStep(note);
      if (step === undefined) {
        this.reportBeat('technique', 'Trills that are wider than a whole step are left out.', note.beat);
      } else {
        parts.push(element('trill-mark', { 'trill-step': step }));
        this.reportBeat('playback', 'The speed of trills is left out.', note.beat);
      }
    }
    if (note.vibrato !== 0) {
      parts.push(element('wavy-line', { type: 'start', number: 1 }), element('wavy-line', { type: 'stop', number: 1 }));
    }
    const tremolo = note.beat.tremoloPicking;
    if (tremolo && isFirst) {
      const type = tremolo.style === 1 ? 'unmeasured' : 'single';
      parts.push(element('tremolo', { type }, type === 'unmeasured' ? 0 : tremolo.marks));
    }
    return parts;
  }

  private technical(note: model.Note, isFirst: boolean): Markup[] {
    const { beat } = note;
    const { staff } = beat.voice.bar;
    const parts: Markup[] = [];
    if (note.isStringed && !isDrum(note)) {
      parts.push(
        element('string', {}, staff.tuning.length - note.string + 1),
        element('fret', {}, Math.max(note.fret, 0)),
      );
    }
    const fingers = isKeyboard(this.track.playbackInfo.program) ? keyboardFingers : frettingFingers;
    const left = fingers[note.leftHandFinger];
    const right = pluckingFingers[note.rightHandFinger];
    if (left !== null) parts.push(element('fingering', {}, left));
    if (right !== null) parts.push(element('pluck', {}, right));
    parts.push(...this.harmonic(note), ...this.bends(note));
    if (isFirst) {
      if (beat.pickStroke !== 0) parts.push(element(beat.pickStroke === 1 ? 'up-bow' : 'down-bow'));
      if (beat.tap) parts.push(element('tap', {}, 'T'));
      if (beat.golpe !== 0) parts.push(element('golpe', { placement: beat.golpe === 1 ? 'below' : 'above' }));
    }
    return parts;
  }

  private harmonic(note: model.Note): Markup[] {
    const type = harmonics[note.harmonicType];
    if (type === null) return [];
    if (type === 'natural') return [element('harmonic', {}, element('natural'))];
    if (type === 'artificial') {
      // The touched fret would have to be a second note, which most programs would show and play as one.
      this.reportBeat(
        'technique',
        'Artificial harmonics are marked, but the fret to touch is left out. alphaTab reads them back as plain notes.',
        note.beat,
      );
      return [element('harmonic', {}, element('artificial'), element('base-pitch'))];
    }
    this.reportBeat('technique', 'Pinch, tapped, semi and feedback harmonics are written as plain notes.', note.beat);
    return [];
  }

  private bends(note: model.Note): Markup[] {
    const points = note.bendPoints;
    if (!note.hasBend || !points || points.length === 0) return [];
    const steps = bendSteps(points);
    const start = points[0].value;
    // A bend on a tied note goes on from where the last one ended.
    const isPreBend = start > 0 && !note.isContinuedBend;
    const count = steps.length + (isPreBend ? 1 : 0);
    if (count > 0 && !this.isEvenBend(points, count, isPreBend)) {
      this.reportBeat('playback', 'The exact timing of bends is left out.', note.beat);
    }
    const readStart = isPreBend ? start : Math.max(0, -(steps[0] ?? 0));
    if (start !== readStart) {
      this.reportBeat(
        'technique',
        'The height at which a bend goes on over a tie is left out. Riffbook reads it back as starting at another height.',
        note.beat,
      );
    }
    // Values are quarter tones. MusicXML wants negative numbers for pre-bends and releases.
    const bend = (value: number, type?: string) =>
      element('bend', {}, element('bend-alter', {}, value / 2), type !== undefined && element(type));
    return [
      ...(isPreBend ? [bend(-start, 'pre-bend')] : []),
      ...steps.map((step) => bend(step, step < 0 ? 'release' : undefined)),
    ];
  }

  /** Whether the steps of a bend are spread evenly over the note, which is what a reader has to assume. */
  private isEvenBend(points: model.BendPoint[], count: number, isPreBend: boolean) {
    const first = isPreBend ? 1 : 0;
    const values = [points[0].value];
    for (const step of bendSteps(points)) values.push(values[values.length - 1] + step);
    return points.every(({ offset, value }) => {
      const position = (offset / 60) * count - first;
      if (position <= 0) return value === values[0];
      const index = Math.min(Math.floor(position), values.length - 1);
      const next = values[Math.min(index + 1, values.length - 1)];
      return Math.abs(values[index] + (next - values[index]) * (position - index) - value) < 0.01;
    });
  }

  private articulations(note: model.Note): Markup[] {
    const slideOut = slidesOut[note.slideOutType];
    return [
      note.isStaccato && 'staccato',
      accents[note.accentuated],
      slidesIn[note.slideInType],
      (slideOut === 'doit' || slideOut === 'falloff') && slideOut,
    ].flatMap((name) => (name ? [element(name)] : []));
  }
}
