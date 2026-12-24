import { expect, test } from 'vitest';
import { findTabs, formatName, lastPlayed } from './tabs.ts';
import type { Tab } from './tabs.ts';

function tab(fields: Partial<Tab>): Tab {
  return {
    id: fields.title ?? 'id',
    title: 'Untitled',
    artist: null,
    instruments: 'Guitar',
    tunings: 'Standard',
    sourceFormat: 'gp5',
    isDraft: false,
    lastPlayedAtUtc: null,
    ...fields,
  };
}

// Local times, as the person's clock shows them.
const now = new Date(2026, 11, 24, 9, 30);
const at = (year: number, month: number, day: number, hour = 12) => new Date(year, month - 1, day, hour).toISOString();

test('last played counts calendar days, not 24 hour spans', () => {
  expect(lastPlayed(null, now)).toBe('Not played yet');
  expect(lastPlayed(at(2026, 12, 24, 0), now)).toBe('Played today');
  expect(lastPlayed(at(2026, 12, 23, 23), now)).toBe('Played yesterday');
  expect(lastPlayed(at(2026, 12, 22, 1), now)).toBe('Played 2 days ago');
  expect(lastPlayed(at(2026, 12, 18), now)).toBe('Played 6 days ago');
});

test('a week or more back, last played is a date: the day in this year, the month in an older one', () => {
  const thisYear = lastPlayed(at(2026, 12, 17), now);
  expect(thisYear).toMatch(/^Played .*17/);
  expect(thisYear).not.toContain('2026');

  const older = lastPlayed(at(2025, 3, 12), now);
  expect(older).toMatch(/^Played .*2025/);
  expect(older).not.toContain('12');
});

test('a time the device clock puts in the future, or one that is not a time, does not break the row', () => {
  expect(lastPlayed(at(2026, 12, 25), now)).toBe('Played today');
  expect(lastPlayed('soon', now)).toBe('Not played yet');
});

test('formats show under the names players know, and an unknown one as the API sent it', () => {
  expect(['gp3', 'gp4', 'gp5', 'gpx', 'gp', 'musicxml', 'alphatex'].map(formatName)).toEqual([
    'GP3',
    'GP4',
    'GP5',
    'GPX',
    'GP',
    'MusicXML',
    'alphaTex',
  ]);
  expect(formatName('abc')).toBe('abc');
});

test('with no search and no instrument the list is returned as it is', () => {
  const tabs = [tab({ title: 'One' }), tab({ title: 'Two' })];

  expect(findTabs(tabs, '', null)).toBe(tabs);
});

test('an instrument matches a whole name in the list, not part of one', () => {
  const tabs = [
    tab({ title: 'Duo', instruments: 'Guitar, Bass' }),
    tab({ title: 'Low', instruments: 'Bass' }),
    tab({ title: 'Keys', instruments: 'Piano, Other' }),
  ];

  expect(findTabs(tabs, '', 'Bass').map((t) => t.title)).toEqual(['Duo', 'Low']);
  expect(findTabs(tabs, '', 'Guitar').map((t) => t.title)).toEqual(['Duo']);
  expect(findTabs(tabs, '', 'Ukulele')).toEqual([]);
});

test('every searched word must be in the title or the artist', () => {
  const tabs = [
    tab({ title: 'Slow Blues in A', artist: 'Riffbook Tests' }),
    tab({ title: 'Fast Blues in E' }),
    tab({ title: 'Études', artist: 'Señor Uke' }),
  ];

  expect(findTabs(tabs, 'blues', null).map((t) => t.title)).toEqual(['Slow Blues in A', 'Fast Blues in E']);
  expect(findTabs(tabs, 'BLUES slow', null).map((t) => t.title)).toEqual(['Slow Blues in A']);
  expect(findTabs(tabs, 'tests blues', null).map((t) => t.title)).toEqual(['Slow Blues in A']);
  expect(findTabs(tabs, 'etudes senor', null).map((t) => t.title)).toEqual(['Études']);
  expect(findTabs(tabs, 'blues polka', null)).toEqual([]);
});
