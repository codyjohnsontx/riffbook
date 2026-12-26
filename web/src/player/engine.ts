// This file and exporters.ts are the only ones that run alphaTab. Nothing on
// the first page load imports them: the tab screen asks for them when a tab
// opens, so alphaTab, its music font and the SoundFont are downloaded then and
// not before.
//
// alphaTab draws a "alphaTab.net" credit above the first line of a longer
// score. Its authors ask that it stays visible, so nothing here hides, covers
// or crops it. See https://alphatab.net/docs/attribution.
import * as alphaTab from '@coderline/alphatab';
import musicFontUrl from '@coderline/alphatab/font/Bravura.woff2?url';
import soundFontUrl from '@coderline/alphatab/soundfont/sonivox.sf2?url';
import type { Score } from './notes.ts';

/** The file could not be read as a tab. */
export class TabFileError extends Error {
  constructor() {
    super('The file could not be read as a tab');
    this.name = 'TabFileError';
  }
}

/**
 * Reads a tab file into alphaTab's model. `format` is the name the API gives
 * the content ("gp5", "musicxml", "alphatex" and so on), or null when it is
 * not known and alphaTab has to work it out from the bytes.
 */
export function readScore(bytes: Uint8Array, format: string | null): Score {
  const settings = new alphaTab.Settings();
  let score: Score;
  try {
    if (format === 'alphatex') {
      // Told directly: left to guess, alphaTab tries its binary readers first, and they give up on a short text.
      const importer = new alphaTab.importer.AlphaTexImporter();
      importer.initFromString(new TextDecoder().decode(bytes).replace(/^\uFEFF/, ''), settings);
      score = importer.readScore();
    } else {
      score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
    }
  } catch {
    throw new TabFileError();
  }
  if (score.tracks.length === 0 || score.masterBars.length === 0) {
    throw new TabFileError();
  }
  return score;
}

/** A first drawing that has not finished after this long counts as failed. */
export const DRAWING_GIVE_UP_AFTER_MS = 30_000;

export type Rect = { x: number; y: number; width: number; height: number };

/** The colours and letter sizes of the sheet, read from the look by whoever draws it. */
export type SheetLook = {
  font: string;
  textSize: number;
  fretSize: number;
  notation: string;
  quiet: string;
  staff: string;
  /** One colour for each string, from the highest. */
  strings: string[];
};

/** A sheet alphaTab is drawing into an element. */
export type Sheet = {
  showTrack(trackIndex: number): void;
  /**
   * Where a bar was drawn, measured from the top left of the element. Null until it has been drawn.
   * Bars of rest that alphaTab draws as one all give the place of that one.
   */
  barRect(barIndex: number): Rect | null;
  /** The bar drawn at a point of the element, if any. */
  barAt(x: number, y: number): number | null;
  destroy(): void;
};

function colour(value: string) {
  return alphaTab.model.Color.fromJson(value)!;
}

// Fret numbers on the tab staff take the colour of their string, as they do in the notes display.
function colourFretNumbers(score: Score, strings: string[]) {
  if (strings.length === 0) {
    return;
  }
  const colours = strings.map(colour);
  for (const track of score.tracks) {
    for (const staff of track.staves) {
      const stringCount = staff.tuning.length;
      for (const bar of staff.bars) {
        for (const voice of bar.voices) {
          for (const beat of voice.beats) {
            for (const note of beat.notes) {
              // A note that is on no string (a piano's, say) has no string number at all.
              if (!(note.string >= 1 && note.string <= stringCount)) {
                continue;
              }
              note.style ??= new alphaTab.model.NoteStyle();
              note.style.colors.set(
                alphaTab.model.NoteSubElement.GuitarTabFretNumber,
                colours[(stringCount - note.string) % colours.length],
              );
            }
          }
        }
      }
    }
  }
}

function contains(bounds: { x: number; y: number; w: number; h: number }, x: number, y: number) {
  return x >= bounds.x && x <= bounds.x + bounds.w && y >= bounds.y && y <= bounds.y + bounds.h;
}

/**
 * Starts alphaTab drawing one track of a score into `host`. `onDrawn` runs
 * each time a drawing is finished (the first one, and again after a resize or
 * a change of track); `onError` if alphaTab cannot draw it, or if the first
 * drawing takes too long.
 */
export function createSheet(
  host: HTMLElement,
  score: Score,
  trackIndex: number,
  look: SheetLook,
  onDrawn: () => void,
  onError: () => void,
): Sheet {
  colourFretNumbers(score, look.strings);

  const settings = new alphaTab.Settings();
  settings.core.smuflFontSources = new Map([[alphaTab.FontFileFormat.Woff2, musicFontUrl]]);
  // The window shows the title, so the sheet does not repeat it.
  for (const element of [
    alphaTab.NotationElement.ScoreTitle,
    alphaTab.NotationElement.ScoreSubTitle,
    alphaTab.NotationElement.ScoreArtist,
    alphaTab.NotationElement.ScoreAlbum,
  ]) {
    settings.notation.elements.set(element, false);
  }

  // The look's lettering is wide, so notes get a little more room than alphaTab gives by default.
  settings.display.stretchForce = 1.1;

  const resources = settings.display.resources;
  resources.mainGlyphColor = colour(look.notation);
  resources.secondaryGlyphColor = colour(look.quiet);
  resources.scoreInfoColor = colour(look.notation);
  resources.barSeparatorColor = colour(look.notation);
  resources.barNumberColor = colour(look.quiet);
  resources.staffLineColor = colour(look.staff);
  // No lettering under the look's smallest size. alphaTab's own defaults go down to 11 pixels.
  for (const [element, font] of resources.elementFonts) {
    resources.elementFonts.set(
      element,
      new alphaTab.model.Font(look.font, Math.max(font.size, look.textSize), font.style, font.weight),
    );
  }
  resources.tablatureFont = new alphaTab.model.Font(look.font, look.fretSize);
  resources.graceFont = new alphaTab.model.Font(look.font, look.textSize);
  resources.numberedNotationFont = new alphaTab.model.Font(look.font, look.textSize);

  // The synthesizer and its SoundFont are loaded with the tab, ready for the
  // transport. Nothing here plays, so alphaTab's own cursor, its click-to-seek
  // and its scrolling of the page to the playing position stay off; the
  // screen marks the chosen bar and scrolls to it itself.
  settings.player.playerMode = alphaTab.PlayerMode.EnabledSynthesizer;
  settings.player.soundFont = soundFontUrl;
  settings.player.enableCursor = false;
  settings.player.enableUserInteraction = false;
  settings.player.scrollMode = alphaTab.ScrollMode.Off;

  const api = new alphaTab.AlphaTabApi(host, settings);
  // alphaTab draws in a worker file and says nothing when that file does not load, so the wait for the first drawing has an end.
  const givingUp = setTimeout(onError, DRAWING_GIVE_UP_AFTER_MS);
  const answered = () => clearTimeout(givingUp);
  api.postRenderFinished.on(answered);
  api.renderer.error.on(answered);
  api.postRenderFinished.on(onDrawn);
  api.renderer.error.on(onError);
  api.renderScore(score, [trackIndex]);

  const masterBars = () => api.renderer.boundsLookup?.staffSystems.flatMap((system) => system.bars) ?? [];

  return {
    showTrack(index) {
      api.renderTracks([score.tracks[index]]);
    },
    barRect(barIndex) {
      const bounds = masterBars().findLast((bar) => bar.index <= barIndex)?.visualBounds;
      return bounds ? { x: bounds.x, y: bounds.y, width: bounds.w, height: bounds.h } : null;
    },
    barAt(x, y) {
      return masterBars().find((bar) => contains(bar.realBounds, x, y))?.index ?? null;
    },
    destroy() {
      answered();
      api.destroy();
    },
  };
}
