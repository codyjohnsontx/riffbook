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

function writeMidi(openScore: Score) {
  const settings = new alphaTab.Settings();
  // The channels are set on a copy, so the open tab keeps its own.
  const { JsonConverter } = alphaTab.model;
  const score = JsonConverter.jsObjectToScore(JsonConverter.scoreToJsObject(openScore), settings);
  assignChannels(score);

  const file = new alphaTab.midi.MidiFile();
  // One MIDI track for each track of the tab, so a program that opens the file keeps the parts apart.
  file.format = alphaTab.midi.MidiFileFormat.MultiTrack;
  // `true` keeps to what a standard MIDI file can hold, which is what other programs read.
  const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(file, true);
  new alphaTab.midi.MidiFileGenerator(score, settings, handler).generate();
  return file.toBinary();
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
    about: 'The whole tab.',
    write: (score) => new alphaTab.exporter.Gp7Exporter().export(score, new alphaTab.Settings()),
  },
  {
    id: 'alphatex',
    name: 'alphaTex',
    extension: 'alphatex',
    mime: 'text/plain;charset=utf-8',
    about: 'The whole tab, as text.',
    write: (score) =>
      new TextEncoder().encode(new alphaTab.exporter.AlphaTexExporter().exportToString(score, new alphaTab.Settings())),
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
