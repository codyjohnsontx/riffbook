// The file formats an open tab can be exported to. Like engine.ts, this file
// runs alphaTab, so it is loaded with the playing screen and not with the app.
// Every file is made in the browser from the score alphaTab has read; nothing
// is sent anywhere.
import * as alphaTab from '@coderline/alphatab';
import type { Score } from './notes.ts';

export type ExportFormat = {
  id: string;
  /** The format's name on the export menu. */
  name: string;
  /** The file name's ending, without the dot. */
  extension: string;
  /** The media type the file is handed to the browser as. */
  mime: string;
  /** What the menu says about a file of this format. */
  about: string;
  /** What the format cannot hold, said on the menu. Left out when nothing the tab shows is lost. */
  loses?: string;
  write(score: Score): Uint8Array;
};

/** The channel standard MIDI keeps for drums, counted from 0. */
const DRUM_CHANNEL = 9;
const PITCHED_CHANNELS = Array.from({ length: 16 }, (_, channel) => channel).filter((channel) => channel !== DRUM_CHANNEL);

/** The instruments a track plays through the tab. Tracks with the same ones can share a channel. */
function soundOf(track: alphaTab.model.Track) {
  const { Instrument, Bank } = alphaTab.model.AutomationType;
  const changes = track.staves
    .flatMap((staff) => staff.bars.flatMap((bar) => bar.voices.flatMap((voice) => voice.beats)))
    .flatMap((beat) =>
      beat.automations
        .filter(({ type }) => type === Instrument || type === Bank)
        .map(({ type, value }) => [beat.absolutePlaybackStart, type, value]),
    );
  return JSON.stringify([track.playbackInfo.bank, track.playbackInfo.program, changes]);
}

/**
 * Gives each track channels a standard MIDI file has: drums the drum channel,
 * and every other track two of its own, the second for its bent notes. When
 * there are too few for that a track has one, and when there are too few for
 * that as well, tracks share, with the same instrument as far as possible.
 */
function assignChannels(score: Score) {
  const drums = score.tracks.filter((track) => track.isPercussion);
  const pitched = score.tracks.filter((track) => !track.isPercussion);
  for (const { playbackInfo } of drums) {
    playbackInfo.primaryChannel = DRUM_CHANNEL;
    playbackInfo.secondaryChannel = DRUM_CHANNEL;
  }

  if (pitched.length * 2 <= PITCHED_CHANNELS.length) {
    pitched.forEach(({ playbackInfo }, i) => {
      playbackInfo.primaryChannel = PITCHED_CHANNELS[2 * i];
      playbackInfo.secondaryChannel = PITCHED_CHANNELS[2 * i + 1];
    });
    return;
  }

  const sounds = pitched.map(soundOf);
  const unplaced = new Set(sounds);
  const used: { channel: number; sound: string; tracks: number }[] = [];
  pitched.forEach(({ playbackInfo }, i) => {
    const sound = sounds[i];
    const isNew = unplaced.delete(sound);
    const free = PITCHED_CHANNELS.length - used.length;
    // A second track of a sound takes a channel only when each sound still to come can have one.
    if (free > (isNew ? 0 : unplaced.size)) {
      used.push({ channel: PITCHED_CHANNELS[used.length], sound, tracks: 0 });
    }
    const alike = used.filter((each) => each.sound === sound);
    const place = (alike.length > 0 ? alike : used).reduce((least, each) => (each.tracks < least.tracks ? each : least));
    place.tracks++;
    playbackInfo.primaryChannel = place.channel;
    playbackInfo.secondaryChannel = place.channel;
  });
}

/** A copy of a score, to change for a file while the open tab stays as it is. */
function copyOf(score: Score): Score {
  const { JsonConverter } = alphaTab.model;
  return JsonConverter.jsObjectToScore(JsonConverter.scoreToJsObject(score), new alphaTab.Settings());
}

/** The staves that sound higher or lower than they are written, which alphaTex sets with `\transpose`. Drums have no pitch to move. */
const transposedStaves = (score: Score) =>
  score.tracks.flatMap((track) => track.staves).filter((staff) => staff.transpositionPitch !== 0 && !staff.isPercussion);

const notesOf = (staff: alphaTab.model.Staff) =>
  staff.bars.flatMap((bar) => bar.voices.flatMap((voice) => voice.beats.flatMap((beat) => beat.notes)));

/** Moves the pitch each trill of a staff goes to, which alphaTab keeps apart from the note's own, by a number of semitones. */
function moveTrills(staff: alphaTab.model.Staff, semitones: number) {
  for (const note of notesOf(staff).filter((each) => each.isTrill)) {
    note.trillValue += semitones;
  }
}

/**
 * Writes the events of a standard MIDI file. A tune that opens with a grace
 * note is moved later by the grace note's length, and alphaTab 1.9.0 moves a
 * bend in a standard file by that length twice. This takes one of them off.
 */
class StandardMidiFileHandler extends alphaTab.midi.AlphaSynthMidiFileHandler {
  constructor(file: alphaTab.midi.MidiFile) {
    // `true` keeps to what a standard MIDI file can hold, which is what other programs read.
    super(file, true);
  }

  override addNoteBend(track: number, tick: number, channel: number, key: number, value: number) {
    super.addNoteBend(track, tick - this.tickShift, channel, key, value);
  }
}

function writeMidi(openScore: Score) {
  // The channels and trills are changed on a copy, so the open tab keeps its own.
  const score = copyOf(openScore);
  assignChannels(score);
  // alphaTab plays the note of a trill as it sounds, but the pitch it goes to as it is written.
  for (const staff of transposedStaves(score)) {
    moveTrills(staff, -staff.transpositionPitch);
  }

  const file = new alphaTab.midi.MidiFile();
  // One MIDI track for each track of the tab, so a program that opens the file keeps the parts apart.
  file.format = alphaTab.midi.MidiFileFormat.MultiTrack;
  new alphaTab.midi.MidiFileGenerator(score, new alphaTab.Settings(), new StandardMidiFileHandler(file)).generate();
  return file.toBinary();
}

/** Moves the notes of a staff that are written as pitches, not as frets, by a number of semitones. */
function moveWrittenPitches(staff: alphaTab.model.Staff, semitones: number) {
  for (const note of notesOf(staff).filter((each) => each.isPiano)) {
    const pitch = note.octave * 12 + note.tone + semitones;
    note.octave = Math.floor(pitch / 12);
    note.tone = pitch - note.octave * 12;
  }
}

/**
 * A Guitar Pro file has no place for a part that sounds higher or lower than
 * it is written, and alphaTab's exporter leaves that out, so the file would
 * sound different from the open tab. The file is made from a copy in which
 * such a part is written as it sounds: its strings are tuned up or down by
 * that much, and notes written as pitches are moved. The file sounds the same
 * and stores the same strings and frets. The numbers on alphaTab's drawn sheet
 * can differ, because it adds the setting to the frets it draws.
 */
function writeGuitarPro(openScore: Score) {
  let score = openScore;
  if (transposedStaves(openScore).length > 0) {
    score = copyOf(openScore);
    for (const staff of transposedStaves(score)) {
      // alphaTab counts down: a staff that sounds two semitones higher has -2.
      const higher = -staff.transpositionPitch;
      const strings = staff.stringTuning.tunings.map((pitch) => pitch + higher);
      staff.stringTuning.tunings = strings;
      // The tuning's old name is no longer true of it.
      staff.stringTuning.name = alphaTab.model.Tuning.findTuning(strings)?.name ?? '';
      moveWrittenPitches(staff, higher);
      // A trill is kept as the pitch it goes to, so it moves with its note and stays on its fret.
      moveTrills(staff, higher);
      staff.transpositionPitch = 0;
    }
  }
  return new alphaTab.exporter.Gp7Exporter().export(score, new alphaTab.Settings());
}

/**
 * alphaTex holds a transposed part as it is written, with how far it sounds
 * from that. alphaTab's exporter writes a fretted note that way, but a note
 * written as a pitch it writes as it sounds, so the file's reader would move
 * it a second time. The file is made from a copy in which those notes are
 * moved the other way first.
 */
function writeAlphaTex(openScore: Score) {
  let score = openScore;
  if (transposedStaves(openScore).length > 0) {
    score = copyOf(openScore);
    for (const staff of transposedStaves(score)) {
      moveWrittenPitches(staff, staff.transpositionPitch);
    }
  }
  return new TextEncoder().encode(new alphaTab.exporter.AlphaTexExporter().exportToString(score, new alphaTab.Settings()));
}

/**
 * The formats, in the order the menu lists them. A new format is one more
 * entry here: the menu, the file name and the download need no change.
 *
 * MusicXML is not listed yet. Its exporter is Riffbook's own and arrives in a
 * separate change.
 */
export const EXPORT_FORMATS: ExportFormat[] = [
  {
    id: 'gp7',
    name: 'Guitar Pro 7',
    extension: 'gp',
    mime: 'application/octet-stream',
    about: 'The tab, for Guitar Pro 7 and later.',
    loses: 'Some details change: bends and whammy bar moves with more than three points are simplified or left out, a bend grace note becomes a full note and makes the rest of its bar late, and slurs, trill speed, and volume and balance changes during the tune are lost.',
    write: writeGuitarPro,
  },
  {
    id: 'alphatex',
    name: 'alphaTex',
    extension: 'alphatex',
    mime: 'text/plain;charset=utf-8',
    about: 'The whole tab, as text.',
    write: writeAlphaTex,
  },
  {
    id: 'midi',
    name: 'MIDI',
    extension: 'mid',
    mime: 'audio/midi',
    about: 'Sound only.',
    loses: 'Loses strings, frets and tab marks. Repeats are written out.',
    write: writeMidi,
  },
];
