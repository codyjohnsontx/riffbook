// The library's data: what a tab looks like in the API's answers, the calls
// that read and change the library, and the words a row shows. No React here.
import { api } from '../app/api.ts';

/** One tab as GET /api/tabs lists it. The row uses these fields; the API sends a few more. */
export type Tab = {
  id: string;
  title: string;
  artist: string | null;
  /** A short list such as "Guitar, Bass". */
  instruments: string;
  /** A short list such as "Dropped D, Standard". Empty when the file names no tuning. */
  tunings: string;
  sourceFormat: string;
  isDraft: boolean;
  lastPlayedAtUtc: string | null;
};

/** The instruments the filter offers. A tab with none of them shows only under All. */
export const INSTRUMENTS = ['Guitar', 'Bass', 'Ukulele'] as const;
export type Instrument = (typeof INSTRUMENTS)[number];

/** The API refuses a larger file. Checked here first, so a large file is not sent only to be refused. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const TOO_LARGE = 'The file is larger than 10 MB.';

/** Long enough to send the largest file over a slow line. */
export const IMPORT_GIVE_UP_AFTER_MS = 5 * 60_000;

const FORMAT_NAMES: Record<string, string> = {
  gp3: 'GP3',
  gp4: 'GP4',
  gp5: 'GP5',
  gpx: 'GPX',
  gp: 'GP',
  musicxml: 'MusicXML',
  alphatex: 'alphaTex',
};

function isTab(value: unknown): value is Tab {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const tab = value as Record<string, unknown>;
  return (
    typeof tab.id === 'string' &&
    typeof tab.title === 'string' &&
    (tab.artist === null || typeof tab.artist === 'string') &&
    typeof tab.instruments === 'string' &&
    typeof tab.tunings === 'string' &&
    typeof tab.sourceFormat === 'string' &&
    typeof tab.isDraft === 'boolean' &&
    (tab.lastPlayedAtUtc === null || typeof tab.lastPlayedAtUtc === 'string')
  );
}

/** An answer in another shape is a failed request, not an empty library. */
function expectTab(answer: unknown): Tab {
  if (!isTab(answer)) {
    throw new Error('The API did not answer with a tab');
  }
  return answer;
}

/** The whole library, newest first. */
export async function listTabs(signal: AbortSignal): Promise<Tab[]> {
  const answer = await api('/api/tabs', { signal });
  if (!Array.isArray(answer)) {
    throw new Error('The API did not answer with a list of tabs');
  }
  return answer.map(expectTab);
}

export async function renameTab(id: string, title: string): Promise<Tab> {
  return expectTab(await api(`/api/tabs/${id}`, { method: 'PATCH', body: { title } }));
}

export async function deleteTab(id: string): Promise<void> {
  await api(`/api/tabs/${id}`, { method: 'DELETE' });
}

/** Stores one file as a new tab. `audioRemoved` says the file had audio in it, which Riffbook did not keep. */
export async function importTab(file: File, signal: AbortSignal): Promise<{ tab: Tab; audioRemoved: boolean }> {
  const body = new FormData();
  body.append('file', file, file.name);
  const answer = (await api('/api/tabs', {
    method: 'POST',
    body,
    signal,
    giveUpAfterMs: IMPORT_GIVE_UP_AFTER_MS,
  })) as { tab?: unknown; audioRemoved?: unknown } | null | undefined;
  return { tab: expectTab(answer?.tab), audioRemoved: answer?.audioRemoved === true };
}

/** Lower case and without accents, so "senor" finds "Señor". */
function plain(text: string) {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/** The tabs with every searched word in the title or the artist and, when one is picked, the instrument. */
export function findTabs(tabs: Tab[], search: string, instrument: Instrument | null): Tab[] {
  const words = plain(search).split(/\s+/).filter(Boolean);
  if (words.length === 0 && instrument === null) {
    return tabs;
  }
  return tabs.filter((tab) => {
    if (instrument !== null && !tab.instruments.split(', ').includes(instrument)) {
      return false;
    }
    const text = plain(`${tab.title} ${tab.artist ?? ''}`);
    return words.every((word) => text.includes(word));
  });
}

export function formatName(sourceFormat: string) {
  return FORMAT_NAMES[sourceFormat] ?? sourceFormat;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** "Played today", "Played 3 days ago", then the date once it is a week or more back. */
export function lastPlayed(lastPlayedAtUtc: string | null, now: Date) {
  const played = lastPlayedAtUtc === null ? null : new Date(lastPlayedAtUtc);
  if (played === null || Number.isNaN(played.getTime())) {
    return 'Not played yet';
  }
  const days = Math.round((startOfDay(now) - startOfDay(played)) / DAY_MS);
  if (days <= 0) {
    return 'Played today';
  }
  if (days === 1) {
    return 'Played yesterday';
  }
  if (days < 7) {
    return `Played ${days} days ago`;
  }
  // Kept short for the narrow list: the day within this year, the month for an older one.
  const date =
    played.getFullYear() === now.getFullYear()
      ? played.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
      : played.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  return `Played ${date}`;
}
