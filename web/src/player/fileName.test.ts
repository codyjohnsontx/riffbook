import { expect, test } from 'vitest';
import { exportFileName } from './fileName.ts';

test('a plain title is the file name, with the ending after a dot', () => {
  expect(exportFileName('Porch Steps', 'gp')).toBe('Porch Steps.gp');
  expect(exportFileName('Porch Steps', 'alphatex')).toBe('Porch Steps.alphatex');
  expect(exportFileName('Porch Steps', 'mid')).toBe('Porch Steps.mid');
});

test('what parts a path becomes a hyphen, so the name cannot point into another folder', () => {
  expect(exportFileName('AC/DC', 'gp')).toBe('AC-DC.gp');
  expect(exportFileName('../../etc/passwd', 'gp')).toBe('-..-etc-passwd.gp');
  expect(exportFileName('C:\\Tabs\\Riff', 'gp')).toBe('C--Tabs-Riff.gp');
  expect(exportFileName('Verse | Chorus', 'mid')).toBe('Verse - Chorus.mid');
});

test('characters a file name cannot hold are left out', () => {
  expect(exportFileName('What? <Live> "Riff" *', 'gp')).toBe('What Live Riff.gp');
});

test('line breaks and other control characters become one space', () => {
  expect(exportFileName('Porch\r\n\tSteps\u0000\u0007 two', 'gp')).toBe('Porch Steps two.gp');
  expect(exportFileName('Porch\u2028Steps', 'gp')).toBe('Porch Steps.gp');
});

test('spaces and dots are trimmed from both ends', () => {
  expect(exportFileName('  .hidden riff...  ', 'gp')).toBe('hidden riff.gp');
  expect(exportFileName('Study No. 3', 'gp')).toBe('Study No. 3.gp');
});

test('a title with nothing a file name can hold gets a name all the same', () => {
  expect(exportFileName('', 'gp')).toBe('tab.gp');
  expect(exportFileName('???', 'mid')).toBe('tab.mid');
  expect(exportFileName(' . ', 'alphatex')).toBe('tab.alphatex');
});

test('a name Windows keeps for a device is not used by itself', () => {
  expect(exportFileName('CON', 'gp')).toBe('tab-CON.gp');
  expect(exportFileName('nul', 'gp')).toBe('tab-nul.gp');
  expect(exportFileName('LPT1', 'mid')).toBe('tab-LPT1.mid');
  expect(exportFileName('com2.backup', 'gp')).toBe('tab-com2.backup.gp');
  // Only the whole name counts.
  expect(exportFileName('Concerto', 'gp')).toBe('Concerto.gp');
  expect(exportFileName('Aux Input Blues', 'gp')).toBe('Aux Input Blues.gp');
});

test('letters of other scripts and accents are kept', () => {
  expect(exportFileName('Canción del río', 'gp')).toBe('Canción del río.gp');
  expect(exportFileName('さくら', 'gp')).toBe('さくら.gp');
  expect(exportFileName('Вечерний звон', 'mid')).toBe('Вечерний звон.mid');
});

test('an accent written as a separate mark is joined to its letter', () => {
  expect(exportFileName('Cancio\u0301n', 'gp')).toBe('Canci\u00f3n.gp');
});

test('marks that turn the direction of text around are left out', () => {
  // Shown, this title would read as "Riff pg.exe".
  expect(exportFileName('Riff \u202Eexe.gp', 'gp')).toBe('Riff exe.gp.gp');
  expect(exportFileName('\u2066Riff\u2069\u200F', 'gp')).toBe('Riff.gp');
});

test('a long title is cut to a length every file system takes, between letters', () => {
  const bytes = (name: string) => new TextEncoder().encode(name).length;

  const long = exportFileName('Study '.repeat(100), 'alphatex');
  expect(bytes(long)).toBeLessThanOrEqual(180 + '.alphatex'.length);
  expect(long.startsWith('Study Study Study')).toBe(true);
  expect(long.endsWith('Study.alphatex')).toBe(true);

  // Each of these is one letter to a reader and several bytes in a file name.
  const family = '\u{1F469}\u200D\u{1F469}\u200D\u{1F467}';
  const emoji = exportFileName(family.repeat(40), 'gp');
  expect(bytes(emoji)).toBeLessThanOrEqual(183);
  expect(emoji).toBe(`${family.repeat(10)}.gp`);

  const accents = exportFileName('e\u0301\u0302\u0303'.repeat(100), 'gp');
  expect(accents.normalize('NFD').replace('.gp', '').length % 4).toBe(0);
});
