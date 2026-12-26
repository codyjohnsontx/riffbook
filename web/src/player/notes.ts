// What the notes display shows, worked out from a file alphaTab has read.
// Only alphaTab's types are used here, so this stays out of the first page
// load and can be tested without drawing anything.
import type { midi, model } from '@coderline/alphatab';
import { pitchClassName } from '../theory/pitch.ts';

export type Score = model.Score;

/**
 * When alphaTab plays each beat, which it works out with the sounds. In a tune
 * with swing that is not when the beat is written.
 */
export type PlayedTimes = Pick<midi.MidiTickLookup, 'getRelativeBeatPlaybackRange'>;

export type StringInfo = {
  /** 1 is the highest string, as players count them and as tab is written. */
  number: number;
  /** The open string's note name, such as "E" or "F#". */
  note: string;
  /** The open string as a MIDI note number, where 60 is middle C. A capo is not counted in. */
  midi: number;
};

export type TrackInfo = {
  index: number;
  name: string;
  /** From the highest string to the lowest. Empty when the file has no tab for the track. */
  strings: StringInfo[];
  /** The fret the capo is on, or 0 without one. The frets of the tab are counted from it. */
  capo: number;
  /** The highest fret the track plays, or 0 when it has no tab. */
  highestFret: number;
};

export type NoteMark = {
  /** 1 is the highest string. */
  string: number;
  fret: number;
  /** A muted note, written as an X in tab. */
  dead: boolean;
  /** Held over from the note before, so not struck again. */
  tied: boolean;
};

/** Everything that starts at one moment of a bar. `notes` is empty for a rest. */
export type Moment = {
  /** Where it is written, in alphaTab's ticks from the start of the bar. Below 0 for a grace note before the first beat. */
  start: number;
  /** When it is played, counted the same way. Later than `start` for the off-beat notes of a tune with swing. */
  played: number;
  /** How long until the next moment, in alphaTab's ticks. Sets how wide the moment is drawn. */
  length: number;
  notes: NoteMark[];
};

// alphaTab's marks for a bar that repeats earlier ones, kept as types so nothing of alphaTab is loaded here.
const NO_SIMILE: model.SimileMark.None = 0;
const SIMPLE_SIMILE: model.SimileMark.Simple = 1;

/**
 * The staff whose strings and frets a track is shown by: its first that the
 * file shows as tab. A Guitar Pro file gives every track a tuning, a piano's
 * too, so a tuning by itself does not make a track fretted.
 */
function frettedStaff(track: model.Track) {
  return track.staves.find((staff) => !staff.isPercussion && staff.showTablature && staff.tuning.length > 0);
}

/** A note as the displays show it, or null for one that is on no string (a piano's, say). */
function noteMark(note: model.Note, stringCount: number): NoteMark | null {
  if (!(note.string >= 1 && note.string <= stringCount)) {
    return null;
  }
  return {
    // alphaTab counts strings from the lowest; players count from the highest.
    string: stringCount - note.string + 1,
    fret: note.fret,
    dead: note.isDead,
    tied: note.isTieDestination,
  };
}

function highestFret(staff: model.Staff) {
  let highest = 0;
  for (const bar of staff.bars) {
    for (const voice of bar.voices) {
      for (const beat of voice.beats) {
        for (const note of beat.notes) {
          if (noteMark(note, staff.tuning.length)) {
            highest = Math.max(highest, note.fret);
          }
        }
      }
    }
  }
  return highest;
}

/**
 * The bar whose written notes a bar plays. A bar with a repeat sign has none
 * of its own: a simple sign plays the bar before, a two-bar sign the bar two
 * before, and that bar can carry a sign too.
 */
function writtenBar(staff: model.Staff, barIndex: number) {
  let index = barIndex;
  while (index >= 0 && staff.bars[index].simileMark !== NO_SIMILE) {
    index -= staff.bars[index].simileMark === SIMPLE_SIMILE ? 1 : 2;
  }
  // A sign with nothing before it to repeat leaves the bar as it is written.
  return index >= 0 ? index : barIndex;
}

export function trackInfos(score: Score): TrackInfo[] {
  return score.tracks.map((track, index) => {
    const staff = frettedStaff(track);
    return {
      index,
      name: track.name.trim() || `Track ${index + 1}`,
      // alphaTab lists a tuning from the highest string down, as MIDI note numbers.
      strings: (staff?.tuning ?? []).map((midi, i) => ({
        number: i + 1,
        note: pitchClassName(midi),
        midi,
      })),
      capo: staff?.capo ?? 0,
      highestFret: staff ? highestFret(staff) : 0,
    };
  });
}

/**
 * The notes of one bar of one track, in the order they are played. Notes of
 * every voice that start together share a moment, so a chord is one moment.
 * A bar the file does not have gives no moments. Until `times` is known, each
 * moment counts as played where it is written.
 */
export function barMoments(score: Score, trackIndex: number, barIndex: number, times?: PlayedTimes | null): Moment[] {
  const track = score.tracks[trackIndex];
  const staff = track && frettedStaff(track);
  if (!staff || !staff.bars[barIndex] || !score.masterBars[barIndex]) {
    return [];
  }
  const written = writtenBar(staff, barIndex);
  const bar = staff.bars[written];
  const masterBar = score.masterBars[written];

  const stringCount = staff.tuning.length;
  const byStart = new Map<number, NoteMark[]>();
  const playedAt = new Map<number, number>();
  for (const voice of bar.voices) {
    for (const beat of voice.beats) {
      if (beat.isEmpty) {
        continue;
      }
      // A grace note is played just before the beat it leans on. Before a bar's first beat, its start is negative.
      const start = beat.playbackStart;
      const notes = byStart.get(start) ?? [];
      byStart.set(start, notes);
      const played = times?.getRelativeBeatPlaybackRange(beat)?.startTick ?? start;
      playedAt.set(start, Math.min(played, playedAt.get(start) ?? played));
      for (const note of beat.notes) {
        // A note that is on no string has no place in the display.
        const mark = noteMark(note, stringCount);
        if (mark) {
          notes.push(mark);
        }
      }
    }
  }

  const starts = [...byStart.keys()].sort((a, b) => a - b);
  const end = Math.max(masterBar.calculateDuration(), (starts.at(-1) ?? 0) + 1);
  return starts.map((start, i) => ({
    start,
    played: playedAt.get(start)!,
    length: (starts[i + 1] ?? end) - start,
    notes: byStart.get(start)!.sort((a, b) => a.string - b.string),
  }));
}

/**
 * Which moment is sounding when the player is `tick` ticks into the bar: the
 * last one it has played. Before the first one it is the first, and -1 in a bar with none.
 */
export function momentAt(moments: Moment[], tick: number) {
  return Math.max(moments.length > 0 ? 0 : -1, moments.findLastIndex((moment) => moment.played <= tick));
}

/**
 * The notes of a track that sound while the player's cursor is on `beat`:
 * the notes of that beat, and those of the bar's other voices that started
 * earlier and are still held, marked as tied. From the highest string to the
 * lowest, with one note for a string. Empty for a rest, and for a track that
 * has no tab. A beat starts and ends when alphaTab plays it, which with swing
 * is not where it is written. Until `times` is known, it is where it is written.
 */
export function notesUnderCursor(beat: model.Beat, times?: PlayedTimes | null): NoteMark[] {
  const staff = frettedStaff(beat.voice.bar.staff.track);
  const bar = staff?.bars[beat.voice.bar.index];
  if (!staff || !bar) {
    return [];
  }
  const startOf = (each: model.Beat) => times?.getRelativeBeatPlaybackRange(each)?.startTick ?? each.playbackStart;
  const endOf = (each: model.Beat) =>
    times?.getRelativeBeatPlaybackRange(each)?.endTick ?? each.playbackStart + each.playbackDuration;
  const at = startOf(beat);
  const byString = new Map<number, NoteMark>();
  for (const voice of bar.voices) {
    for (const each of voice.beats) {
      const sounding = each === beat || (startOf(each) <= at && at < endOf(each));
      if (!sounding || each.isEmpty) {
        continue;
      }
      for (const note of each.notes) {
        const mark = noteMark(note, staff.tuning.length);
        // The cursor's own beat comes first where two voices are on one string.
        if (mark && (each === beat || !byString.has(mark.string))) {
          // A note that started before the cursor's beat is not struck now.
          byString.set(mark.string, startOf(each) < at ? { ...mark, tied: true } : mark);
        }
      }
    }
  }
  return [...byString.values()].sort((a, b) => a.string - b.string);
}

/** One moment in words, for a screen reader: "string 6 fret 0, string 5 fret 2". */
export function momentInWords(moment: Moment) {
  return moment.notes
    .map((note) => {
      const what = note.dead ? 'muted' : `fret ${note.fret}`;
      return `string ${note.string} ${what}${note.tied ? ' held' : ''}`;
    })
    .join(', ');
}
