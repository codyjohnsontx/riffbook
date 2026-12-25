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

function writeMidi(score: Score) {
  const file = new alphaTab.midi.MidiFile();
  // One MIDI track for each track of the tab, so a program that opens the file keeps the parts apart.
  file.format = alphaTab.midi.MidiFileFormat.MultiTrack;
  // `true` keeps to what a standard MIDI file can hold, which is what other programs read.
  const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(file, true);
  new alphaTab.midi.MidiFileGenerator(score, new alphaTab.Settings(), handler).generate();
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
