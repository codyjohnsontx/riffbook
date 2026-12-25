// @vitest-environment node
import { importer, model } from '@coderline/alphatab';
import { describe, expect, test } from 'vitest';
import { validateXML } from 'xmllint-wasm';
import { type MusicXmlIssue, writeMusicXml } from './musicXml.ts';
import musicXmlSchema from './testdata/musicxml-4.0/musicxml.xsd?raw';
import xlinkSchema from './testdata/musicxml-4.0/xlink.xsd?raw';

// All music in this file was written for these tests.

/** The two attributes that the MusicXML schema uses from the XML namespace. */
const xmlSchema = `<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"
  targetNamespace="http://www.w3.org/XML/1998/namespace">
  <xs:attribute name="lang" type="xs:language"/>
  <xs:attribute name="space" type="xs:NCName"/>
</xs:schema>`;

/** Checks a file against the official MusicXML 4.0 schema and returns what is wrong with it. */
async function schemaErrors(musicXml: string) {
  const result = await validateXML({
    xml: { fileName: 'score.musicxml', contents: musicXml },
    // The schema names the files it needs by web address. Nothing is loaded from the network here.
    schema: { fileName: 'musicxml.xsd', contents: musicXmlSchema.replaceAll('http://www.musicxml.org/xsd/', '') },
    preload: [
      { fileName: 'xlink.xsd', contents: xlinkSchema },
      { fileName: 'xml.xsd', contents: xmlSchema },
    ],
    initialMemoryPages: 512,
    maxMemoryPages: 4096,
  });
  return result.valid ? [] : result.errors.map(({ message }) => message);
}

const fromAlphaTex = (alphaTex: string) => importer.ScoreLoader.loadAlphaTex(alphaTex);
const fromMusicXml = (musicXml: string) =>
  importer.ScoreLoader.loadScoreFromBytes(new TextEncoder().encode(musicXml));

/** Writes a score, checks the file against the schema and reads it back with alphaTab. */
async function roundTrip(source: string | model.Score) {
  const before = typeof source === 'string' ? fromAlphaTex(source) : source;
  const { musicXml, issues } = writeMusicXml(before);
  expect(await schemaErrors(musicXml)).toEqual([]);
  return { before, after: fromMusicXml(musicXml), musicXml, issues };
}

/** alphaTab reads spaces in names as no-break spaces. */
const plain = (text: string) => text.replaceAll('\u00A0', ' ');

const beatsOf = (score: model.Score, track = 0) =>
  score.tracks[track].staves.flatMap((staff) => staff.bars.flatMap((bar) => bar.voices.flatMap(({ beats }) => beats)));
const notesOf = (score: model.Score, track = 0) => beatsOf(score, track).flatMap(({ notes }) => notes);

function describeNote(note: model.Note) {
  const place = note.isStringed ? `${note.fret}.${note.string}` : 'no string';
  return [place, `pitch ${note.realValue}`, note.isTieDestination && 'tied', note.isDead && 'dead', note.isGhost && 'ghost']
    .filter(Boolean)
    .join(' ');
}

function describeBeat(beat: model.Beat) {
  const isBarRest = beat.isRest && beat.voice.beats.length === 1;
  return {
    notes: beat.isRest ? 'rest' : beat.notes.map(describeNote).sort(),
    // The value of a rest that fills its bar says nothing, only its length counts. alphaTab sets that of grace notes.
    value: isBarRest || beat.graceType !== 0 ? null : `${beat.duration}${'.'.repeat(beat.dots)}`,
    tuplet: beat.hasTuplet ? `${beat.tupletNumerator}:${beat.tupletDenominator}` : null,
    grace: beat.graceType,
    // alphaTab rounds lengths in tuplets down to whole ticks of 1/960 of a quarter note.
    length: Math.round(beat.displayDuration / 10),
  };
}

/** Notes, strings, frets, pitches, lengths and bars, with everything around them that decides how they are played. */
const describeScore = (score: model.Score) => ({
  bars: score.masterBars.map((bar) => ({
    time: `${bar.timeSignatureNumerator}/${bar.timeSignatureDenominator}`,
    isCommon: bar.timeSignatureCommon,
    start: bar.start,
    isPickup: bar.isAnacrusis,
    isRepeatStart: bar.isRepeatStart,
    repeatCount: bar.repeatCount,
    endings: bar.alternateEndings,
    feel: bar.tripletFeel,
    tempo: bar.tempoAutomations.map(({ value, ratioPosition }) => [value, Number(ratioPosition.toFixed(4))]),
  })),
  tracks: score.tracks.map((track) => ({
    name: plain(track.name),
    shortName: plain(track.shortName),
    program: track.playbackInfo.program,
    channel: track.playbackInfo.primaryChannel,
    volume: track.playbackInfo.volume,
    balance: track.playbackInfo.balance,
    staves: track.staves.map((staff) => ({
      tuning: staff.isPercussion ? [] : staff.tuning,
      capo: staff.capo,
      isPercussion: staff.isPercussion,
      shownHigherBy: -staff.displayTranspositionPitch,
      bars: staff.bars.map((bar) => ({
        key: `${bar.keySignature} ${bar.keySignatureType}`,
        repeats: bar.simileMark,
        voices: (bar.simileMark === 0 ? bar.voices : []).filter((voice) => !voice.isEmpty).map((voice) => voice.beats.map(describeBeat)),
      })),
    })),
  })),
});

async function expectSameMusic(source: string | model.Score) {
  const result = await roundTrip(source);
  expect(describeScore(result.after)).toEqual(describeScore(result.before));
  return result;
}

const tablatureOnly = 'Only the tablature staff is written, not the other staves that show the same notes.';
const shownNotes = 'Riffbook reads the notes of a repeated bar back too, and shows them along with the repeat sign.';
/** The issues other than the one that every track shown with standard notation gets. */
const besidesLayout = (issues: MusicXmlIssue[]) =>
  issues.filter(({ message }) => message !== tablatureOnly).map(({ message }) => message);

const count = (musicXml: string, text: string) => musicXml.split(text).length - 1;

/** The written length of each bar of a file with one voice. Notes of a chord sound together and count once. */
const barLengths = (musicXml: string) =>
  musicXml
    .split('</measure>')
    .slice(0, -1)
    .map((bar) =>
      bar
        .split('<note')
        .filter((note) => !note.includes('<chord/>'))
        .reduce((sum, note) => sum + Number(/<duration>(\d+)/.exec(note)?.[1] ?? 0), 0),
    );

describe('notes and bars', () => {
  test('keeps strings, frets, chords, rests, dots and ties', async () => {
    const { musicXml, issues } = await expectSameMusic(`
      \\ts 4 4
      :8 0.6 3.6 (0.5 2.4 2.3) r :4 5.1 12.2 |
      3.3.4 { d } 5.3.8 r.16 24.1.16 7.4.8 { dd } 7.4.32 |
      :2 3.5 -.5.4 -.5.4 |
      -.5.1 |
      r.1`);
    expect(besidesLayout(issues)).toEqual([]);
    expect(musicXml).toContain('<string>6</string>\n<fret>0</fret>');
    expect(count(musicXml, '<tied type="start"/>')).toBe(3);
  });

  test('keeps every note value from a quadruple whole to a 256th', async () => {
    await expectSameMusic(`\\ts 32 4 3.3.-4 3.3.-2 3.3.1 3.3.2 3.3.4 3.3.8 3.3.16 3.3.32 3.3.64 3.3.128 3.3.256`);
  });

  test('keeps tuplets exact, so that a bar is as long as its time signature', async () => {
    const { musicXml } = await expectSameMusic(`
      ${'3.3.8 { tu 3 } '.repeat(2)} r.8 { tu 3 } ${'3.3.16 { tu 5 } '.repeat(5)} ${'3.3.16 { tu 7 } '.repeat(7)} 5.3.4 |
      ${'3.3.4 { tu 3 } '.repeat(3)} (1.1 2.2).4 { tu 3 } 3.3.8 { tu 3 } 5.3.4 { tu 3 } r.8 { tu 3 }`);
    const divisions = Number(/<divisions>(\d+)/.exec(musicXml)?.[1]);
    const lengths = barLengths(musicXml);
    expect(divisions % (3 * 5 * 7)).toBe(0);
    expect(lengths).toEqual([divisions * 4, divisions * 4]);
    expect(count(musicXml, '<tuplet type="start"')).toBe(count(musicXml, '<tuplet type="stop"'));
  });

  test('rounds lengths without drifting when tuplets do not fit any allowed division', async () => {
    const tuplet = (notes: number, inTimeOf: number) => `3.3.8 { tu ${notes} ${inTimeOf} } `.repeat(notes);
    const { musicXml } = await expectSameMusic(
      `\\ts 8 8 ${[tuplet(7, 8), tuplet(9, 8), tuplet(11, 8), tuplet(13, 8)].join('|')} | ${tuplet(5, 4)} r.2`,
    );
    const divisions = Number(/<divisions>(\d+)/.exec(musicXml)?.[1]);
    expect(divisions).toBeLessThanOrEqual(16383);
    expect(barLengths(musicXml)).toEqual(Array<number>(5).fill(divisions * 4));
  });

  test('keeps grace notes on and before the beat', async () => {
    await expectSameMusic(`3.3 { gr } 5.3 3.3 { gr ob } 5.3 3.3 { gr } 5.3 { gr } 7.3.2`);
  });

  test('keeps voices, also when the first one is empty', async () => {
    const { after } = await expectSameMusic(`
      \\voice 0.1.4 1.1.4 3.1.2 | 0.1.1 | 5.1.2 r.2
      \\voice 3.6.2 2.6.8 0.6.8 r.4 | 3.5.2 { d } | 0.6.1`);
    expect(after.tracks[0].staves[0].bars[0].voices).toHaveLength(2);

    const second = await roundTrip(`\\voice | 0.1.1 \\voice 3.6.1 | 0.6.1`);
    expect(second.musicXml).toContain('<note print-object="no">\n<rest measure="yes"/>');
    expect(notesOf(second.after).map(describeNote)).toEqual(notesOf(second.before).map(describeNote));
  });

  test('keeps time, key and tempo changes and a pickup bar', async () => {
    const { musicXml } = await expectSameMusic(`
      \\tempo 96
      \\ts 3 4 \\ks d \\ac 3.3.4 |
      3.3.4*3 |
      \\ts 6 8 \\ks eminor \\tempo 132.5 3.3.8*6 |
      \\ts common \\ks abmajor r.1 |
      \\ts 5 16 \\ks c#major 1.1.16*5`);
    expect(musicXml).toContain('implicit="yes"');
    expect(count(musicXml, '<time')).toBeGreaterThanOrEqual(4);
  });

  test('keeps a tempo change inside a bar', async () => {
    const score = fromAlphaTex(`\\tempo 100 3.3.4 3.3.4 3.3.4 3.3.4`);
    score.masterBars[0].tempoAutomations.push(model.Automation.buildTempoAutomation(false, 0.5, 80, 2));
    await expectSameMusic(score);
  });

  test('keeps repeats and alternate endings', async () => {
    const { musicXml } = await expectSameMusic(`
      \\ro 1.1.1 | 2.1.1 | \\ae (1 2) 3.1.1 | \\ae (1 2) \\rc 3 4.1.1 | \\ae 3 5.1.1 | \\ro \\rc 2 6.1.1 | 7.1.1`);
    expect(musicXml).toContain('<ending number="1,2" type="start">1., 2.</ending>');
    expect(musicXml).toContain('<ending number="1,2" type="stop"/>\n<repeat direction="backward" times="3"/>');
    expect(musicXml).toContain('<ending number="3" type="discontinue"/>');
  });

  test('keeps swing, sections, jumps and bar repeats', async () => {
    const { after, musicXml } = await expectSameMusic(`
      \\tf triplet8th \\section "A" "Verse" 1.1.1 |
      \\simile simple r.1 | \\simile none \\jump segno 2.1.1 |
      \\tf none \\jump dacoda 3.1.1 | \\jump dalsegnoalcoda 4.1.1 | \\jump coda 5.1.1`);
    expect(after.masterBars[0].section?.marker).toBe('A Verse');
    expect(after.masterBars.map(({ directions }) => [...(directions ?? [])])).toEqual([
      [],
      [],
      [model.Direction.TargetSegno],
      [model.Direction.JumpDaCoda],
      [model.Direction.JumpDalSegno],
      [model.Direction.TargetCoda],
    ]);
    expect(musicXml).toContain('<words>D.S. al Coda</words>');
  });

  const written = (musicXml: string) =>
    musicXml
      .split('</measure>')
      .slice(0, -1)
      .map((bar) => [...bar.matchAll(/<fret>(\d+)</g)].map(([, fret]) => Number(fret)));
  const cutMarks = 'Ties, slurs and other marks over a bar line are cut off there in the bars that repeat it.';

  test('writes the notes of repeated bars next to the sign', async () => {
    const { musicXml, issues, after } = await expectSameMusic(`
      0.6.4 { txt "once" lyrics "la" } 2.5 { h }.4 4.5.4 -.5.4 | \\simile simple r.1 | \\simile simple r.1 |
      \\simile none 5.1.1 | 7.1.1 | \\simile firstofdouble r.1 | \\simile secondofdouble r.1 | \\simile none 1.1.1`);
    const first = [0, 2, 4, 4];
    expect(written(musicXml)).toEqual([first, first, first, [5], [7], [5], [7], [1]]);
    expect(count(musicXml, '<measure-repeat type="start"')).toBe(2);
    expect(musicXml).not.toContain('<forward>');
    expect([count(musicXml, '>once<'), count(musicXml, '>la<')]).toEqual([1, 1]);
    for (const mark of ['tied', 'slur', 'hammer-on']) {
      expect([count(musicXml, `<${mark} type="start"`), count(musicXml, `<${mark} type="stop"`)]).toEqual([3, 3]);
    }
    expect(besidesLayout(issues)).toEqual([shownNotes]);
    // The notes are now in the repeated bars themselves, and are the ones that are written.
    const again = await expectSameMusic(after);
    expect(written(again.musicXml)).toEqual(written(musicXml));
    expect(again.issues).toEqual([]);
  });

  test('cuts off and reports marks that go out of a repeated bar', async () => {
    const { musicXml, issues } = await expectSameMusic(`
      3.3.2 { cre } 5.3.2 { cre } | -.3.2 { cre } 7.3 { slur a }.2 | \\simile firstofdouble r.1 |
      \\simile secondofdouble r.1 | \\simile none 8.3 { slur a }.1`);
    expect(written(musicXml)).toEqual([[3, 5], [5, 7], [3, 5], [5, 7], [8]]);
    for (const mark of ['<tied', '<slur']) {
      expect([count(musicXml, `${mark} type="start"`), count(musicXml, `${mark} type="stop"`)]).toEqual([1, 1]);
    }
    expect(count(musicXml, '<wedge type="crescendo"')).toBe(count(musicXml, '<wedge type="stop"'));
    expect(issues.filter(({ message }) => message === cutMarks)).toMatchObject([{ kind: 'note', track: 0, bar: 3 }]);
  });

  test('gives the notes of a repeated bar their own dynamics', async () => {
    const { after } = await expectSameMusic('3.3.2 { dy p } 3.3.2 { dy ff } | \\simile simple r.1');
    const { P, FF } = model.DynamicValue;
    expect(notesOf(after).map(({ beat }) => beat.dynamics)).toEqual([P, FF, P, FF]);
  });

  test.each([
    ['the first bar', '\\simile simple r.1 | \\simile none 3.3.1', 1],
    ['a bar after one of another length', '3.3.1 | \\ts 3 4 \\simile simple r.2 { d }', 2],
  ])('reports a repeat sign without notes in %s', async (_name, alphaTex, bar) => {
    const { issues } = await expectSameMusic(alphaTex);
    expect(issues.filter(({ kind }) => kind === 'note')).toMatchObject([
      { message: 'The sign for a repeated bar is written without notes where no bar of the same length can be repeated.', bar, count: 1 },
    ]);
  });

  test('reports notes in a repeated bar that are not the ones it repeats', async () => {
    const { musicXml, issues } = await roundTrip('3.3.1 | \\simile simple 5.3.1');
    expect(written(musicXml)).toEqual([[3], [3]]);
    expect(issues.filter(({ kind }) => kind === 'note')).toMatchObject([{ bar: 2, count: 1 }]);
  });

  const ownNotes = 'Notes in a bar that is shown as a repeat of the bars before it are left out.';

  test.each([
    ['a bend', '3.3 { b (0 4) }.2 5.3.2'],
    ['a palm mute', '3.3 { pm }.2 5.3.2'],
    ['a dead note', '3.3 { x }.2 5.3.2'],
    ['a hammer-on', '3.3 { h }.2 5.3.2'],
    ['a slide', '3.3 { sl }.2 5.3.2'],
    ['a tie', '3.3.2 -.3.2'],
    ['a fingering', '3.3 { lf 2 }.2 5.3.2'],
    ['other dynamics', '3.3.2 { dy pp } 5.3.2 { dy pp }'],
    ['a crescendo', '3.3.2 { cre } 5.3.2 { cre }'],
    ['a pick stroke', '3.3.2 { sd } 5.3.2'],
    ['a mark that is never written', '3.3.2 { s } 5.3.2'],
  ])('reports %s in a repeated bar if the bar it repeats has none', async (name, bar) => {
    const plainBar = name === 'a tie' ? '3.3.2 { dy f } 3.3.2' : '3.3.2 { dy f } 5.3.2';
    const own = async (first: string, second: string) => {
      const { issues } = await roundTrip(`${first} | \\simile simple ${second}`);
      return issues.filter(({ message }) => message === ownNotes);
    };
    expect(await own(plainBar, bar)).toMatchObject([{ kind: 'note', track: 0, bar: 2, count: 1 }]);
    expect(await own(bar, plainBar)).toHaveLength(1);
    expect(await own(bar, bar)).toEqual([]);
  });

  test.each([
    ['a tie into it', '-.3.1 | \\simile none 5.3.1'],
    ['a shift slide out of it', '3.3 { ss }.1 | \\simile none 5.3.1'],
    ['a legato slide out of it', '3.3 { sl }.1 | \\simile none 5.3.1'],
    ['a hammer-on out of it', '3.3 { h }.1 | \\simile none 5.3.1'],
    ['a pull-off out of it', '3.3 { h }.1 | \\simile none 2.3.1'],
    ['a slur out of it', '3.3 { slur a }.1 | \\simile none 5.3 { slur a }.1'],
    ['a slur over whole beats out of it', '3.3.1 { legatoOrigin } | \\simile none 5.3.1'],
  ])('reports the notes of a repeated bar with %s', async (_name, bars) => {
    const { after, issues } = await roundTrip(`3.3.1 | \\simile simple ${bars}`);
    expect(issues.filter(({ message }) => message === ownNotes)).toEqual([
      { kind: 'note', message: ownNotes, track: 0, bar: 2, count: 1 },
    ]);
    expect(writeMusicXml(after).issues.filter(({ message }) => message === ownNotes)).toEqual([]);
  });

  test('lists no notes as left out when a repeated bar with many marks was read back', async () => {
    const { after } = await roundTrip(`
      3.3.4 { dy p } 5.3 { h }.4 7.3 { sl }.4 9.3 { b (0 4) }.4 |
      -.3 { b (4 0) }.4 { dy ff cre } 3.3 { pm lf 2 }.4 { cre } 5.3 { v st }.4 { su } 7.3 { sl }.4 |
      \\simile simple r.1 | \\simile none 9.3 { nh lr }.4 3.3 { x }.4 5.3 { ac tr 7 }.4 -.3.4 | \\simile simple r.1`);
    expect(writeMusicXml(after).issues.filter(({ message }) => message === ownNotes)).toEqual([]);
  });

  test.each([
    ['a slide over a bar line', '3.3 { sl }.1 | 5.3.1 | \\simile firstofdouble r.1 | \\simile secondofdouble r.1'],
    [
      'an extra empty beat after tuplets in another staff',
      `\\track "P" \\instrument 0 \\staff {score} \\tuning piano \\clef g2 c5.1 | ${'c5.16 { tu 7 4 } '.repeat(21)} c5.4
      \\staff {score} \\tuning piano \\clef f4 c3.1 | \\simile simple r.1`,
    ],
    [
      'a slur after an extra empty beat',
      `\\track "P" \\instrument 0 \\staff {score} \\tuning piano \\clef g2 c5.1 | ${'c5.16 { tu 7 4 } '.repeat(21)} c5.4
      \\staff {score} \\tuning piano \\clef f4 c3 { slur a }.2 d3 { slur a }.2 | \\simile simple r.1`,
    ],
  ])('lists no notes as left out when a repeated bar with %s was read back', async (_name, alphaTex) => {
    const { after } = await roundTrip(alphaTex);
    expect(notesOf(after).some(({ beat }) => beat.voice.bar.simileMark !== 0)).toBe(true);
    expect(writeMusicXml(after).issues.filter(({ message }) => message === ownNotes)).toEqual([]);
  });

  test('keeps a fermata out of the bars that repeat its bar', async () => {
    const { after, issues } = await expectSameMusic('3.3.2 3.3.2 { fermata medium 1 } | \\simile simple r.1');
    expect(after.masterBars.map(({ fermata }) => fermata?.size ?? 0)).toEqual([1, 0]);
    expect(besidesLayout(issues)).not.toContain('Text and marks on beats of an empty voice or a repeated bar are left out.');
    expect(writeMusicXml(after).issues).toEqual([]);
  });

  test('reports slurs that do not fit into a repeated bar because of those that are open there', async () => {
    const names = Array.from({ length: 16 }, (_, index) => index);
    const chord = `(${names.map((index) => `${'cdefgab'[index % 7]}${3 + Math.floor(index / 7)} { slur s${index} }`).join(' ')}).1`;
    const { musicXml, issues } = await roundTrip(`
      \\track "P" \\instrument 0 \\staff {score} \\tuning piano \\clef g2 c5.1 | ${chord} | ${chord}
      \\staff {score} \\tuning piano \\clef f4 c3 { slur a }.2 d3 { slur a }.2 | \\simile simple r.1 | \\simile none c3.1`);
    expect(count(musicXml, '<slur type="start"')).toBe(17);
    expect(count(musicXml, '<slur type="stop"')).toBe(17);
    expect(issues.filter(({ message }) => message.startsWith('More than 16'))).toMatchObject([{ track: 0, bar: 2, count: 1 }]);
  });

  const { Direction } = model;
  test.each([
    [Direction.TargetSegnoSegno, 'A second segno', Direction.TargetSegno, 'the first segno'],
    [Direction.TargetDoubleCoda, 'A second coda', Direction.TargetCoda, 'the first coda'],
    [Direction.JumpDaCapoAlCoda, 'D.C. al Coda', Direction.JumpDaCapo, 'D.C.'],
    [Direction.JumpDaCapoAlDoubleCoda, 'D.C. al Double Coda', Direction.JumpDaCapo, 'D.C. and a text'],
    [Direction.JumpDaCapoAlFine, 'D.C. al Fine', Direction.JumpDaCapo, 'D.C.'],
    [Direction.JumpDalSegnoAlCoda, 'D.S. al Coda', Direction.JumpDalSegno, 'D.S.'],
    [Direction.JumpDalSegnoAlDoubleCoda, 'D.S. al Double Coda', Direction.JumpDalSegno, 'D.S. and a text'],
    [Direction.JumpDalSegnoAlFine, 'D.S. al Fine', Direction.JumpDalSegno, 'D.S.'],
    [Direction.JumpDalSegnoSegno, 'D.S.S.', Direction.JumpDalSegno, 'D.S. and a text'],
    [Direction.JumpDalSegnoSegnoAlCoda, 'D.S.S. al Coda', Direction.JumpDalSegno, 'D.S. and a text'],
    [Direction.JumpDalSegnoSegnoAlDoubleCoda, 'D.S.S. al Double Coda', Direction.JumpDalSegno, 'D.S. and a text'],
    [Direction.JumpDalSegnoSegnoAlFine, 'D.S.S. al Fine', Direction.JumpDalSegno, 'D.S. and a text'],
    [Direction.JumpDaDoubleCoda, 'To Double Coda', Direction.JumpDaCoda, 'To Coda and a text'],
  ])('reports that jump %i, %s, is read back as a simpler one', async (direction, name, simpler, readAs) => {
    const score = fromAlphaTex('1.1.1 | 2.1.1 | 3.1.1');
    score.masterBars[1].addDirection(direction);
    const { after, issues } = await roundTrip(score);
    expect([...(after.masterBars[1].directions ?? [])]).toEqual([simpler]);
    expect(beatsOf(after).some(({ text }) => text)).toBe(readAs.endsWith('and a text'));
    expect(issues.filter(({ kind }) => kind === 'playback')).toEqual([
      {
        kind: 'playback',
        message: `${name} is written, but Riffbook reads it back as ${readAs}.`,
        track: null,
        bar: 2,
        count: 1,
      },
    ]);
  });

  test.each([
    Direction.TargetFine,
    Direction.TargetSegno,
    Direction.TargetCoda,
    Direction.JumpDaCapo,
    Direction.JumpDalSegno,
    Direction.JumpDaCoda,
  ])('keeps jump %i without an issue', async (direction) => {
    const score = fromAlphaTex('1.1.1 | 2.1.1 | 3.1.1');
    score.masterBars[1].addDirection(direction);
    const { after, issues } = await roundTrip(score);
    expect([...(after.masterBars[1].directions ?? [])]).toEqual([direction]);
    expect(besidesLayout(issues)).toEqual([]);
  });
});

describe('tracks and staves', () => {
  test('writes the tuning from the bottom line up, the capo and the pitch', async () => {
    const { musicXml } = await expectSameMusic(`\\tuning (e4 b3 g3 d3 a2 d2) \\capo 3 0.6.1 | 5.1.1`);
    expect(musicXml).toContain(
      '<staff-tuning line="1">\n<tuning-step>D</tuning-step>\n<tuning-octave>2</tuning-octave>\n</staff-tuning>',
    );
    expect(musicXml).toContain('<capo>3</capo>');
    // D2 with the capo at fret 3 is F2, which a guitar staff shows an octave higher.
    expect(musicXml).toContain('<pitch>\n<step>F</step>\n<octave>3</octave>\n</pitch>');
    expect(musicXml).toContain('<octave-change>-1</octave-change>');
  });

  test.each([
    ['a bass', '\\instrument 33 \\tuning (g2 d2 a1 e1) 0.4.4 3.3.4 5.2.4 7.1.4'],
    ['a five-string bass', '\\instrument 33 \\tuning (g2 d2 a1 e1 b0) 0.5.2 2.4.2'],
    ['a ukulele, whose strings are not in order of pitch', '\\tuning (a4 e4 c4 g4) 0.4.4 0.3.4 0.2.4 3.1.4'],
    ['a seven-string guitar', '\\tuning (e4 b3 g3 d3 a2 e2 b1) 0.7.1'],
    ['a tuning with flats', '\\tuning (eb4 bb3 gb3 db3 ab2 eb2) 0.6.4 0.5.4 0.4.4 0.3.4 | 0.2.2 0.1.2'],
  ])('keeps %s', async (_name, alphaTex) => {
    await expectSameMusic(alphaTex);
  });

  test('keeps several tracks apart', async () => {
    const { musicXml } = await expectSameMusic(`
      \\track "Lead" "Ld." \\staff {score tabs} \\instrument 30 0.1.4 3.1.4 r.2 | 5.1.1
      \\track "Bass" "Bs." \\staff {score tabs} \\instrument 33 \\tuning (g2 d2 a1 e1) 3.4.2 3.4.2 | 0.4.1
      \\track "Uke" "Uk." \\staff {tabs} \\instrument 24 \\tuning (a4 e4 c4 g4) (0.1 0.2 0.3 0.4).1 | r.1`);
    expect(count(musicXml, '<part id=')).toBe(3);
  });

  test('keeps instrument, volume and balance settings', async () => {
    const score = fromAlphaTex('3.3.1');
    for (let value = 0; value <= 16; value++) {
      score.tracks[0].playbackInfo.volume = value;
      score.tracks[0].playbackInfo.balance = value;
      const { playbackInfo } = fromMusicXml(writeMusicXml(score).musicXml).tracks[0];
      expect([playbackInfo.volume, playbackInfo.balance]).toEqual([value, value]);
    }
  });

  test('keeps a piano with two staves, clefs and keys', async () => {
    const { after } = await expectSameMusic(`
      \\track "Piano" \\instrument 0
      \\staff {score} \\tuning piano \\clef g2 \\ks bb c5.4 d5.4 (eb5 g5).2 | bb5.1
      \\staff {score} \\tuning piano \\clef f4 \\ks bb bb2.2 f3.2 | (bb2 d3).2 { d } r.4`);
    expect(after.tracks[0].staves.map(({ bars }) => bars[0].clef)).toEqual([model.Clef.G2, model.Clef.F4]);
  });

  test('writes fingers of keyboards from 1 for the thumb and keeps them', async () => {
    const { Fingers } = model;
    const fingers = [Fingers.Thumb, Fingers.IndexFinger, Fingers.MiddleFinger, Fingers.AnnularFinger, Fingers.LittleFinger];
    // 0-7 are pianos and 16-23 organs. 8 and 24 are the first programs after them.
    for (const [program, written] of [
      [0, ['1', '2', '3', '4', '5']],
      [7, ['1', '2', '3', '4', '5']],
      [16, ['1', '2', '3', '4', '5']],
      [23, ['1', '2', '3', '4', '5']],
      [8, ['T', '1', '2', '3', '4']],
      [24, ['T', '1', '2', '3', '4']],
    ] as const) {
      const score = fromAlphaTex(
        '\\ts 5 4 \\staff {score} \\tuning piano \\clef g2 c4.4 d4.4 e4.4 f4.4 g4.4',
      );
      score.tracks[0].playbackInfo.program = program;
      notesOf(score).forEach((note, index) => (note.leftHandFinger = fingers[index]));
      const { after, musicXml } = await roundTrip(score);
      expect([...musicXml.matchAll(/<fingering>(.)<\/fingering>/g)].map(([, finger]) => finger)).toEqual(written);
      expect(notesOf(after).map(({ leftHandFinger }) => leftHandFinger)).toEqual(fingers);
    }
  });

  test('gives every drum note a note head, without which alphaTab draws none', async () => {
    const { after } = await roundTrip(`
      \\track "Drums" \\instrument percussion \\articulation defaults "Kick (hit)".2 "Hi-Hat (closed)".2`);
    // Black and crossed heads would be 0xE0A4 and 0xE0A9 in SMuFL. These are half notes.
    expect(notesOf(after).map(({ style }) => style?.noteHead)).toEqual([0xe0a3, 0xe0a8]);
  });

  test('keeps the sound of drums', async () => {
    const { after, musicXml, before } = await roundTrip(`
      \\track "Drums" \\instrument percussion \\articulation defaults
      ("Kick (hit)" "Hi-Hat (closed)").8 "Hi-Hat (closed)".8 ("Snare (hit)" "Hi-Hat (closed)").8 r.8 "Snare (hit)".2`);
    const sounds = (score: model.Score) => beatsOf(score).map(({ notes }) => notes.map(({ realValue }) => realValue));
    expect(sounds(before)[0]).toHaveLength(2);
    expect(sounds(after)).toEqual(sounds(before));
    expect(after.tracks[0].staves[0].isPercussion).toBe(true);
    expect(musicXml).toContain('<sign>percussion</sign>');
    expect(notesOf(after).some(({ isDead }) => isDead)).toBe(false);
  });
});

describe('techniques', () => {
  test('keeps hammer-ons, pull-offs, slides and slurs', async () => {
    const { before, after, musicXml, issues } = await expectSameMusic(`
      5.3 { h }.8 7.3 { h }.8 5.3.8 (5.2 { sl } 5.1 { sl }).8 (7.2 { ss } 7.1 { ss }).8 (9.2 9.1).8 r.4 |
      3.4 { sib }.4 3.4 { sia }.4 3.4 { sou }.4 3.4 { sod }.4 |
      3.3 { slur a }.4 5.2.4 7.1 { slur a }.4 r.4`);
    const links = (score: model.Score) =>
      notesOf(score).map((note) => ({
        hammer: note.hammerPullDestination && describeNote(note.hammerPullDestination),
        slide: note.slideTarget && describeNote(note.slideTarget),
      }));
    expect(links(after)).toEqual(links(before));
    expect(musicXml).toContain('<hammer-on type="start" number="1">H</hammer-on>');
    expect(musicXml).toContain('<pull-off type="start" number="1">P</pull-off>');
    for (const name of ['scoop', 'plop', 'doit', 'falloff']) expect(count(musicXml, `<${name}/>`)).toBe(1);
    for (const kind of ['slur', 'slide', 'hammer-on', 'pull-off']) {
      expect(count(musicXml, `<${kind} type="start"`)).toBeGreaterThan(0);
      expect(count(musicXml, `<${kind} type="start"`)).toBe(count(musicXml, `<${kind} type="stop"`));
    }
    const slur = notesOf(after).find((note) => note.beat.voice.bar.index === 2 && note.slurDestination);
    expect([slur?.fret, slur?.slurDestination?.fret]).toEqual([3, 7]);
    expect(besidesLayout(issues)).toEqual([
      'Legato slides are written, but Riffbook reads them back as shift slides with a slur.',
      'Slides into a note from below or above are written, but Riffbook does not read them.',
      'Slides out of a note upwards or downwards are written, but Riffbook does not read them.',
    ]);
  });

  test('gives chords that slide at the same time different numbers', async () => {
    const { musicXml } = await expectSameMusic(`(3.1 { ss } 3.2 { ss } 3.3 { ss } 3.4 { ss }).2 (5.1 5.2 5.3 5.4).2`);
    expect([...musicXml.matchAll(/<slide type="start" number="(\d)"/g)].map(([, number]) => number).sort()).toEqual(
      [...musicXml.matchAll(/<slide type="stop" number="(\d)"/g)].map(([, number]) => number).sort(),
    );
  });

  test('keeps bends, pre-bends and releases', async () => {
    const { before, after, musicXml } = await expectSameMusic(`
      7.3 { b (0 4) }.4 7.3 { b (0 4 0) }.4 7.3 { b (4 4) }.4 7.3 { b (4 0) }.4 | 7.3 { b (0 1) }.4 7.3 { b (4 8) }.2 r.4`);
    const heights = (score: model.Score) =>
      notesOf(score).map(({ bendPoints }) => {
        const values = bendPoints?.map(({ value }) => value) ?? [];
        return values.filter((value, index) => value !== values[index - 1]);
      });
    expect(heights(after)).toEqual(heights(before));
    expect(musicXml).toContain('<bend-alter>-2</bend-alter>\n<pre-bend/>');
    expect(musicXml).toContain('<bend-alter>-2</bend-alter>\n<release/>');
    expect(musicXml).toContain('<bend-alter>0.5</bend-alter>');
  });

  test('keeps the marks of single notes', async () => {
    const { before, after, issues } = await expectSameMusic(`
      x.6.8 3.5 { g }.8 3.4 { pm }.8 3.4 { lr }.8 3.4 { st }.8 3.4 { ac }.8 3.4 { hac }.8 3.4 { ten }.8 |
      3.3 { v }.8 12.3 { nh }.8 3.3 { turn }.8 3.3 { iturn }.8 3.3 { umordent }.8 3.3 { lmordent }.8
      3.3 { lf 2 }.8 3.3 { rf 3 }.8 |
      0.1.4 { su } 0.1.4 { sd } 0.1.4 { tt } 0.1.4 { glpf } | 3.3.4 { tp 2 } 3.3.4 { fermata long } (3.3 3.2).4 { au } (3.3 3.2).4 { ad }`);
    const marks = (score: model.Score) =>
      notesOf(score).map((note) => ({
        isPalmMute: note.isPalmMute,
        isLetRing: note.isLetRing,
        isStaccato: note.isStaccato,
        accentuated: note.accentuated,
        vibrato: note.vibrato,
        harmonic: [note.harmonicType, note.harmonicValue],
        ornament: note.ornament,
        fingers: [note.leftHandFinger, note.rightHandFinger],
        pickStroke: note.beat.pickStroke,
        tap: note.beat.tap,
        golpe: note.beat.golpe,
        tremolo: note.beat.tremoloPicking?.marks,
        fermata: note.beat.fermata?.type,
        arpeggio: note.beat.brushType,
      }));
    expect(marks(after)).toEqual(marks(before));
    expect(besidesLayout(issues).filter((message) => !message.includes('speed of strums'))).toEqual([]);
  });

  test('keeps trills of up to a whole step', async () => {
    const { after, before, issues } = await roundTrip(`5.3 { tr 6 }.4 5.3 { tr 7 }.4 5.3 { tr 9 }.4 r.4`);
    const trills = (score: model.Score) => notesOf(score).map(({ trillValue }) => trillValue);
    expect(trills(after)).toEqual([...trills(before).slice(0, 2), -1]);
    expect(besidesLayout(issues)).toEqual([
      'The speed of trills is left out.',
      'Trills that are wider than a whole step are left out.',
    ]);
  });

  test('keeps dynamics, wedges and octave shifts', async () => {
    const { after, before, musicXml } = await expectSameMusic(`
      3.3.4 { dy p cre } 3.3.4 { dy p cre } 3.3.4 { dy p cre } 3.3.4 { dy ff } |
      3.3.4 { dy ff dec } 3.3.4 { dy ff dec } 3.3.4 { dy mp ot 8va } 3.3.4 { dy mp ot 8va } | 3.3.1 { dy mp }`);
    const marks = (score: model.Score) => beatsOf(score).map((beat) => [beat.dynamics, beat.crescendo, beat.ottava]);
    expect(marks(after)).toEqual(marks(before));
    expect(count(musicXml, '<dynamics>')).toBe(3);
  });

  const loudness = (score: model.Score) =>
    score.tracks[0].staves.map((staff) =>
      staff.bars.map((bar) => bar.voices.map(({ beats }) => beats.filter(({ isRest }) => !isRest).map((beat) => beat.dynamics))),
    );
  const { P, PP, MF, F, FF } = model.DynamicValue;

  test.each([
    [
      'two voices of different loudness',
      `\\voice 0.1.4 { dy mf } 1.1.4 { dy mf } 3.1.2 { dy mf } | 0.1.1 { dy mf }
       \\voice 3.6.2 { dy pp } 2.6.4 { dy pp } 0.6.4 { dy pp } | 3.6.2 { dy pp } 0.6.2 { dy pp }`,
      [[[[MF, MF, MF], [PP, PP, PP]], [[MF], [PP, PP]]]],
    ],
    [
      'one voice that changes later',
      `\\voice 0.1.1 { dy f } | 0.1.4 { dy f } 1.1.4 { dy p } 0.1.2 { dy p } | 0.1.1 { dy p }
       \\voice 3.6.1 { dy f } | 3.6.2 { dy f } 0.6.2 { dy f } | 0.6.2 { dy f } 0.6.2 { dy f }`,
      [[[[F], [F]], [[F, P, P], [F, F]], [[P], [F, F]]]],
    ],
    [
      'two voices with tuplets that alphaTab cannot place exactly',
      `\\voice ${'0.1.8 { tu 7 dy p } '.repeat(7)} | 0.1.2 { dy p } 0.1.2 { dy ff }
       \\voice ${'3.6.8 { tu 7 dy ff } '.repeat(7)} | 3.6.4 { dy ff } 3.6.4 { dy ff } 3.6.2 { dy ff }`,
      [[[Array(7).fill(P), Array(7).fill(FF)], [[P, FF], [FF, FF, FF]]]],
    ],
    [
      'a piano whose hands differ',
      `\\track "Piano" \\instrument 0
       \\staff {score} \\tuning piano \\clef g2 c5.4 { dy f } d5.4 { dy f } e5.2 { dy f } | c5.1 { dy p }
       \\staff {score} \\tuning piano \\clef f4 c3.2 { dy p } d3.2 { dy p } | c3.2 { dy p } d3.2 { dy p }`,
      [[[[F, F, F]], [[P]]], [[[P, P]], [[P, P]]]],
    ],
  ])('keeps the loudness of %s', async (_name, alphaTex, expected) => {
    const { before, after } = await expectSameMusic(alphaTex);
    expect(loudness(before)).toEqual(expected);
    expect(loudness(after)).toEqual(expected);
  });

  test('writes dynamics again where the score shows them again', async () => {
    const score = fromAlphaTex('3.3.4 { dy p } 3.3.4 { dy p } 3.3.4 { dy p } 3.3.4 { dy p }');
    beatsOf(score).forEach((beat, index) => (beat.showDynamics = index !== 1));
    const { after, musicXml } = await roundTrip(score);
    expect(count(musicXml, '<dynamics>')).toBe(3);
    expect(beatsOf(after).map(({ showDynamics }) => showDynamics)).toEqual([true, false, true, true]);
  });

  test('keeps the loudness of the other hand where dynamics are shown again', async () => {
    const score = fromAlphaTex(`\\track "Piano" \\instrument 0
      \\staff {score} \\tuning piano \\clef g2 c5.1 { dy p } | c5.1 { dy p }
      \\staff {score} \\tuning piano \\clef f4 c3.1 { dy f } | r.2 c3.2 { dy f }`);
    beatsOf(score)[1].showDynamics = true;
    const { after } = await roundTrip(score);
    expect(loudness(after)).toEqual([[[[P]], [[P]]], [[[F]], [[F]]]]);
  });

  test('reports hidden dynamics once, unless they are what a reader assumes', async () => {
    const score = fromAlphaTex('3.3.1 { dy f } | 3.3.2 { dy p } 3.3.2 { dy ff } | 3.3.1 { dy f }');
    score.stylesheet.hideDynamics = true;
    const { musicXml, issues } = await roundTrip(score);
    expect(count(musicXml, '<dynamics>')).toBe(0);
    expect(issues.filter(({ kind }) => kind === 'playback')).toEqual([
      { kind: 'playback', message: 'Hidden dynamics are left out.', track: 0, bar: 2, count: 2 },
    ]);

    const loud = fromAlphaTex('3.3.1 { dy f }');
    loud.stylesheet.hideDynamics = true;
    expect(besidesLayout(writeMusicXml(loud).issues)).toEqual([]);
  });

  test.each([
    ['goes on up', '4 8', [0, 4], true],
    ['is released in part', '8 4', [4, 0], true],
    ['is held', '4 4', [], true],
    ['is released', '4 0', [4, 0], false],
  ])('reports the lost height of a bend over a tie only if it is lost: %s', async (_name, points, readBack, isLost) => {
    const [start] = points.split(' ');
    const { before, after, issues } = await roundTrip(`7.3 { b (0 ${start}) }.2 -.3 { b (${points}) }.2`);
    expect(notesOf(before)[1].isContinuedBend).toBe(true);
    expect((notesOf(after)[1].bendPoints ?? []).map(({ value }) => value)).toEqual(readBack);
    expect(issues.filter(({ message }) => message.startsWith('The height at which a bend'))).toMatchObject(
      isLost ? [{ kind: 'technique', track: 0, bar: 1, count: 1 }] : [],
    );
  });

  test('keeps chord names, diagrams, text and lyrics', async () => {
    const { after, musicXml, issues } = await expectSameMusic(`
      \\chord ("F#m7" 2 2 2 2 4 2) { barre 2 }
      (2.1 2.2 2.3 2.4 4.5 2.6).2 { ch "F#m7" txt "softly" lyrics "one" } 3.3.4 { ch "C/G" } 3.3.4 { ch "N.C." }`);
    const [first, second, third] = beatsOf(after);
    expect(first.chord).toMatchObject({ name: 'F#m7', strings: [2, 2, 2, 2, 4, 2], barreFrets: [2] });
    expect([first.text, first.lyrics]).toEqual(['softly', ['one']]);
    expect(musicXml).toContain('<bass>\n<bass-step>G</bass-step>\n</bass>');
    expect(second.chord?.name).toBe('C');
    expect(issues.filter(({ message }) => message.startsWith('The bass note'))).toEqual([
      {
        kind: 'text',
        message: 'The bass note of chords is written, but Riffbook reads the chord back without it.',
        track: 0,
        bar: 1,
        count: 1,
      },
    ]);
    expect(third.text).toBe('N.C.');
  });
});

describe('text and issues', () => {
  test('escapes all text from the score', async () => {
    const nasty = `</words> & <a b="c" d='e'> ]]> &amp; <!-- é 弦 🎸`;
    const score = fromAlphaTex(`\\track "T" 3.3.1 { txt "t" lyrics "l" ch "C" }`);
    const [beat] = beatsOf(score);
    Object.assign(score, { title: nasty, subTitle: nasty, artist: nasty, words: nasty, music: `${nasty}!` });
    Object.assign(score, { copyright: nasty, album: nasty, tab: nasty, notices: nasty, instructions: nasty });
    Object.assign(score.tracks[0], { name: nasty, shortName: nasty });
    Object.assign(score.masterBars[0].tempoAutomations[0], { text: `${nasty} tempo` });
    score.masterBars[0].section = Object.assign(new model.Section(), { marker: nasty });
    beat.text = nasty;
    beat.lyrics = [nasty];
    beat.chord!.name = `C${nasty}`;

    const { after, musicXml } = await roundTrip(score);
    expect(musicXml).not.toContain('<a b');
    expect(musicXml).not.toContain('<!--');
    expect(musicXml).toContain(' &lt;!-- é 弦 🎸 tempo</words>');
    expect([after.title, after.subTitle, after.words, after.copyright, after.tab].map(plain)).toEqual(
      Array<string>(5).fill(nasty),
    );
    expect(plain(after.tracks[0].name)).toBe(nasty);
    expect(after.masterBars[0].section?.marker).toBe(nasty);
    expect(beatsOf(after)[0]).toMatchObject({ text: nasty, lyrics: [nasty] });
    expect(beatsOf(after)[0].chord?.name).toBe(`C${nasty}`);
  });

  test('names no composer when only the artist is known, and keeps the artist', async () => {
    const { after, musicXml, issues } = await roundTrip('\\artist "Band" 3.3.1');
    expect(musicXml).not.toContain('type="composer"');
    expect(musicXml).toContain('<creator>Band</creator>');
    expect([after.artist, after.music]).toEqual(['Band', '']);
    expect(besidesLayout(issues)).toEqual([]);
  });

  test('names the composer when one is known, next to the artist', async () => {
    const { musicXml } = await roundTrip('\\artist "Band" \\music "Composer" 3.3.1');
    expect(musicXml).toContain('<creator type="composer">Composer</creator>\n<creator>Band</creator>');
  });

  test('does not report a replacement character that is in the score itself', async () => {
    const { after, issues } = await roundTrip('\\title "A\uFFFDB" 3.3.1');
    expect(after.title).toBe('A\uFFFDB');
    expect(besidesLayout(issues)).toEqual([]);
  });

  test.each(['constructor', 'toString', '__proto__'])('writes a chord named C%s as another kind', async (kind) => {
    const { musicXml } = await roundTrip(`3.3.1 { ch "C${kind}" }`);
    expect(musicXml).toContain(`<kind text="${kind}">other</kind>`);
  });

  test('rounds and reports pitches between two semitones', async () => {
    const { before, after, issues } = await roundTrip('\\staff {tabs} \\displaytranspose (1.5) 3.3.1');
    expect(notesOf(after).map(describeNote)).toEqual(notesOf(before).map(describeNote));
    expect(issues).toMatchObject([
      { kind: 'note', message: 'Pitches between two semitones are rounded to a semitone.', track: 0, bar: 1, count: 1 },
    ]);
  });

  test('reports grace notes for a bend', async () => {
    const { issues } = await roundTrip('\\staff {tabs} 3.3 { b (0 4) }.4 { gr b } -.3.4');
    expect(issues).toMatchObject([{ kind: 'technique', bar: 1, count: 1 }]);
    expect(issues[0].message).toMatch(/^Grace notes for a bend/);
  });

  test('writes and reports alternate endings above 8', async () => {
    const { musicXml, issues } = await roundTrip('\\ro 0.1.1 | \\ae (8 9 31) \\rc 9 1.1.1');
    expect(musicXml).toContain('<ending number="8,9,31" type="start">8., 9., 31.</ending>');
    expect(besidesLayout(issues)).toEqual(['Alternate endings above 8 are written, but Riffbook does not read them.']);
  });

  test('gives a score that was read back no notes without a length', async () => {
    const { after } = await roundTrip(`\\voice 0.1.1 | ${septuplets('0.1')} \\voice 0.6.1 | 0.6.1`);
    // This also checks the schema, which does not allow a length of 0.
    const { musicXml, after: again } = await roundTrip(after);
    expect(musicXml).not.toContain('<duration>0<');
    expect(notesOf(again).map(describeNote)).toEqual(notesOf(after).map(describeNote));
  });

  test('replaces and reports characters that XML does not allow', async () => {
    const score = fromAlphaTex('3.3.1');
    score.title = 'a\u0000b\u001Bc\uD800d\uFFFFe';
    const { after, issues } = await roundTrip(score);
    expect(after.title).toBe('a\uFFFDb\uFFFDc\uFFFDd\uFFFDe');
    expect(issues).toContainEqual({
      kind: 'text',
      message: 'Characters that XML does not allow are written as \uFFFD.',
      track: null,
      bar: null,
      count: 1,
    });
  });

  test.each([
    ['3.3.2 { tbe dive (0 0 60 -4) }', 'Whammy bar moves'],
    ['3.3.2 { v }', 'Vibrato with the whammy bar'],
    ['3.3.2 { bd }', 'The direction of a strum'],
    ['3.3.2 { rasg ii }', 'Rasgueado'],
    ['3.3.2 { s }', 'Slap and pop'],
    ['3.3.2 { p }', 'Slap and pop'],
    ['3.3.2 { f }', 'Fades'],
    ['3.3.2 { vs }', 'Fades'],
    ['3.3.2 { waho }', 'Wah pedal'],
    ['3.3.2 { barre 3 }', 'Barre marks'],
    ['3.3 { psd }.2', 'Pick slides'],
    ['3.3 { lht }.2', 'Left-hand taps'],
    ['3.3 { vw }.2', 'Wide vibrato'],
    ['3.3 { ph 7 }.2', 'Pinch, tapped, semi and feedback harmonics'],
    ['3.3 { be custom (0 0 10 4 30 2 45 6 60 0) }.2', 'The exact timing of bends'],
    ['3.3.2 { beam split }', 'Beams set by hand'],
    ['3.3.2 { timer }', 'Timers'],
    ['3.3.2 { instrument 40 }', 'Changes of sound'],
  ])('reports what is left out of %s and keeps the note', async (beat, message) => {
    const { before, after, issues } = await roundTrip(`3.3.2 5.3.2 | ${beat} 5.3.2`);
    expect(issues.filter((issue) => issue.message.startsWith(message))).toMatchObject([{ track: 0, bar: 2, count: 1 }]);
    const frets = (score: model.Score) => notesOf(score).map(({ string, fret }) => [string, fret]);
    expect(frets(after)).toEqual(frets(before));
  });

  test('counts an issue once per track, with its first bar', () => {
    const { issues } = writeMusicXml(fromAlphaTex(`3.3.1 | 3.3.2 { s } 3.3.2 { s } | 3.3.1 { s }`));
    expect(issues.filter(({ kind }) => kind === 'technique')).toEqual([
      { kind: 'technique', message: 'Slap and pop marks are left out.', track: 0, bar: 2, count: 3 },
    ]);
    expect(issues).toContainEqual({ kind: 'layout', message: tablatureOnly, track: 0, bar: null, count: 1 });
  });

  test('reports a note without a string on a staff with strings', async () => {
    const score = fromAlphaTex('3.3.1');
    Object.assign(notesOf(score)[0], { string: NaN, fret: NaN, octave: 5, tone: 0 });
    const { after, issues } = await roundTrip(score);
    expect(notesOf(after)[0].realValue).toBe(notesOf(score)[0].realValue);
    expect(besidesLayout(issues)).toEqual(['Notes without a string and fret are written with their pitch only.']);
  });

  test('leaves out a tie over a rest, which alphaTab would read back as a tie to another string', async () => {
    const { after, issues } = await roundTrip('5.3.4 r.4 (-.3 1.2).4 r.4');
    expect(notesOf(after).map(({ fret, isTieDestination }) => [fret, isTieDestination])).toEqual([
      [5, false],
      [5, false],
      [1, false],
    ]);
    expect(besidesLayout(issues)).toEqual([
      'A tie to a note that does not come right after the first one is left out.',
    ]);
  });

  type Read = (score: model.Score) => unknown;
  interface Loss {
    from: string;
    change?: (score: model.Score) => void;
    message: string;
    track?: number | null;
    bar?: number | null;
    read: Read;
    before: unknown;
    after: unknown;
  }
  const firstBeat = (score: model.Score) => beatsOf(score)[0];
  const firstNote = (score: model.Score) => notesOf(score)[0];
  const firstChord = (score: model.Score) => firstBeat(score).chord!;
  const barsOf = (score: model.Score) => score.tracks[0].staves[0].bars;
  const piano = '\\instrument 0 \\staff {score} \\tuning piano \\clef g2';
  const drum = (name: string) => `\\track "D" \\instrument percussion \\articulation defaults "${name}".1`;

  const losses: Record<string, Loss> = {
    'the composer': {
      from: '3.3.1',
      change: (score) => Object.assign(score, { artist: 'Band', music: 'Composer' }),
      message: 'The composer is written, but',
      track: null,
      bar: null,
      read: ({ artist, music }) => [artist, music],
      before: ['Band', 'Composer'],
      after: ['Band', ''],
    },
    'a composer without an artist': {
      from: '3.3.1',
      change: (score) => Object.assign(score, { music: 'Composer' }),
      message: 'The composer is written, but',
      track: null,
      bar: null,
      read: ({ artist, music }) => [artist, music],
      before: ['', 'Composer'],
      after: ['Composer', ''],
    },
    'a composer who is also the artist': {
      from: '3.3.1',
      change: (score) => Object.assign(score, { artist: 'Same', music: 'Same' }),
      message: 'The composer is written, but',
      track: null,
      bar: null,
      read: ({ artist, music }) => [artist, music],
      before: ['Same', 'Same'],
      after: ['Same', ''],
    },
    'the album': {
      from: '\\album "Album" 3.3.1',
      message: 'The album',
      track: null,
      bar: null,
      read: ({ album }) => album,
      before: 'Album',
      after: '',
    },
    'the instructions': {
      from: '3.3.1',
      change: (score) => Object.assign(score, { instructions: 'Play' }),
      message: 'The instructions',
      track: null,
      bar: null,
      read: ({ instructions }) => instructions,
      before: 'Play',
      after: '',
    },
    'a subtitle without a title': {
      from: '\\subtitle "Sub" 3.3.1',
      message: 'A subtitle without a title',
      track: null,
      bar: null,
      read: ({ title, subTitle }) => [title, subTitle],
      before: ['', 'Sub'],
      after: ['Sub', ''],
    },
    'line breaks in notices': {
      from: '3.3.1',
      change: (score) => Object.assign(score, { notices: 'a\nb' }),
      message: 'Line breaks and tabs',
      track: null,
      bar: null,
      read: ({ notices }) => plain(notices),
      before: 'a\nb',
      after: 'a b',
    },
    'the channel for effects': {
      from: '3.3.1',
      change: (score) => Object.assign(score.tracks[0].playbackInfo, { secondaryChannel: 5 }),
      message: 'The MIDI channels',
      bar: null,
      read: ({ tracks: [{ playbackInfo }] }) => [playbackInfo.primaryChannel, playbackInfo.secondaryChannel],
      before: [0, 5],
      after: [0, 1],
    },
    'a tempo label': {
      from: '\\tempo (100 "Fast") 3.3.1 { txt "own" }',
      message: 'The label of a tempo',
      track: null,
      read: (score) => [score.masterBars[0].tempoAutomations[0].text, firstBeat(score).text],
      before: ['Fast', 'own'],
      after: ['', 'own'],
    },
    'a hidden tempo': {
      from: '\\tempo 90 3.3.1',
      change: (score) => Object.assign(score.masterBars[0].tempoAutomations[0], { isVisible: false }),
      message: 'Hidden tempo marks',
      track: null,
      read: ({ masterBars }) => masterBars[0].tempoAutomations[0].isVisible,
      before: false,
      after: true,
    },
    'the name of a section': {
      from: '\\section "A" "Verse" 3.3.1',
      message: 'The marker and the name of a section',
      track: null,
      read: ({ masterBars: [{ section }] }) => [section?.marker, section?.text],
      before: ['A', 'Verse'],
      after: ['A Verse', ''],
    },
    'the sign for common time': {
      from: '3.3.1 | 3.3.1',
      change: ({ masterBars }) => masterBars.forEach((bar) => Object.assign(bar, { timeSignatureCommon: true })),
      message: 'The sign for common or cut time',
      track: null,
      bar: 2,
      read: ({ masterBars }) => masterBars.map((bar) => bar.timeSignatureCommon),
      before: [true, true],
      after: [true, false],
    },
    'rules for beams': {
      from: '3.3.1',
      change: ({ masterBars }) => Object.assign(masterBars[0], { beamingRules: new model.BeamingRules() }),
      message: 'Rules for grouping beams',
      track: null,
      read: ({ masterBars }) => masterBars[0].beamingRules !== undefined,
      before: true,
      after: false,
    },
    'a bar number with a letter': {
      from: '3.3.1',
      change: ({ masterBars }) => Object.assign(masterBars[0], { customBarNumberText: '12a' }),
      message: 'Some bar numbers with letters',
      track: null,
      read: ({ masterBars }) => masterBars[0].barNumberText,
      before: '12a',
      after: '12',
    },
    'the bar line of a repeat': {
      from: '\\rc 2 3.3.1',
      change: (score) => Object.assign(barsOf(score)[0], { barLineRight: model.BarLineStyle.Dotted }),
      message: 'Bar lines that differ',
      read: (score) => barsOf(score)[0].barLineRight,
      before: model.BarLineStyle.Dotted,
      after: model.BarLineStyle.LightHeavy,
    },
    'a plain clef after one with an octave mark': {
      from: `${piano} \\ottava 8vb c4.1 | \\ottava regular c4.1`,
      message: 'Some octave marks of clefs',
      bar: 2,
      read: (score) => barsOf(score).map((bar) => bar.clefOttava),
      before: [model.Ottavia._8vb, model.Ottavia.Regular],
      after: [model.Ottavia._8vb, model.Ottavia._8vb],
    },
    'a clef two octaves up': {
      from: `${piano} \\ottava 15ma c4.1`,
      message: 'Some octave marks of clefs',
      read: (score) => barsOf(score)[0].clefOttava,
      before: model.Ottavia._15ma,
      after: model.Ottavia._15mb,
    },
    'a percussion clef for pitches': {
      from: `${piano} c4.1`,
      change: (score) => Object.assign(barsOf(score)[0], { clef: model.Clef.Neutral }),
      message: 'A percussion clef',
      read: (score) => [barsOf(score)[0].clef, firstNote(score).realValue],
      before: [model.Clef.Neutral, 60],
      after: [model.Clef.G2, 60],
    },
    'a staff with slashes': {
      from: `${piano} c4.1`,
      change: ({ tracks }) => Object.assign(tracks[0].staves[0], { showSlash: true }),
      message: 'Staves with slashes or numbers',
      bar: null,
      read: ({ tracks }) => tracks[0].staves[0].showSlash,
      before: true,
      after: false,
    },
    'an empty bar': {
      from: '3.3.1 | | 3.3.1',
      message: 'Empty beats, voices and bars',
      bar: 2,
      read: (score) => barsOf(score)[1].isEmpty,
      before: true,
      after: false,
    },
    'an empty beat': {
      from: '3.3.2 r.2',
      change: (score) => Object.assign(beatsOf(score)[1], { isEmpty: true }),
      message: 'Empty beats, voices and bars',
      read: (score) => beatsOf(score)[1].isEmpty,
      before: true,
      after: false,
    },
    'text in an empty bar': {
      from: '3.3.1 | | 3.3.1',
      change: (score) => Object.assign(barsOf(score)[1].voices[0].beats[0], { text: 'lost' }),
      message: 'Text and marks on beats of an empty voice',
      bar: 2,
      read: (score) => beatsOf(score).map(({ text }) => text),
      before: [null, 'lost', null],
      after: [null, null, null],
    },
    'a pedal under an empty voice': {
      from: '\\voice | \\voice 3.3.1',
      change: (score) => barsOf(score)[0].sustainPedals.push(new model.SustainPedalMarker()),
      message: 'Sustain pedal marks',
      read: (score) => barsOf(score)[0].sustainPedals.length,
      before: 1,
      after: 0,
    },
    'the length of a fermata': {
      from: '3.3.1 { fermata long 0.8 }',
      message: 'How long a fermata lasts',
      read: (score) => firstBeat(score).fermata?.length,
      before: 0.8,
      after: 0,
    },
    'the strokes of a buzz roll': {
      from: '3.3.1 { tp (3 buzzRoll) }',
      message: 'The number of strokes',
      read: (score) => firstBeat(score).tremoloPicking?.marks,
      before: 3,
      after: 0,
    },
    'a technique on a rest': {
      from: 'r.1',
      change: (score) => Object.assign(firstBeat(score), { pickStroke: model.PickStroke.Up }),
      message: 'Playing techniques on rests',
      read: (score) => firstBeat(score).pickStroke,
      before: model.PickStroke.Up,
      after: model.PickStroke.None,
    },
    'the height of a rest': {
      from: 'r.1',
      change: (score) => Object.assign(firstBeat(score), { restDisplayTone: 4, restDisplayOctave: 5 }),
      message: 'The height at which a rest',
      read: (score) => firstBeat(score).restDisplayTone,
      before: 4,
      after: NaN,
    },
    'a slide into a note': {
      from: '3.3 { sib }.1',
      message: 'Slides into a note',
      read: (score) => firstNote(score).slideInType,
      before: model.SlideInType.IntoFromBelow,
      after: model.SlideInType.None,
    },
    'a slide out of a note': {
      from: '3.3 { sod }.1',
      message: 'Slides out of a note',
      read: (score) => firstNote(score).slideOutType,
      before: model.SlideOutType.OutDown,
      after: model.SlideOutType.None,
    },
    'a legato slide': {
      from: '3.3 { sl }.2 5.3.2',
      message: 'Legato slides',
      read: (score) => firstNote(score).slideOutType,
      before: model.SlideOutType.Legato,
      after: model.SlideOutType.Shift,
    },
    'a slur over whole beats': {
      from: '5.3.2 { legatoOrigin } 7.3.2',
      message: 'A slur over whole beats',
      read: (score) => [firstBeat(score).isLegatoOrigin, firstNote(score).slurDestination?.fret],
      before: [true, undefined],
      after: [false, 7],
    },
    'a slur along with a hammer-on': {
      from: '5.3 { h slur a }.2 7.3 { slur a }.2',
      message: 'Some slurs from notes',
      read: (score) => firstNote(score).slurDestination?.fret,
      before: 7,
      after: undefined,
    },
    'a natural harmonic at fret 2': {
      from: '2.3 { nh }.1',
      message: 'Some natural harmonics',
      read: (score) => firstNote(score).harmonicType,
      before: model.HarmonicType.Natural,
      after: model.HarmonicType.None,
    },
    'vibrato on a trill': {
      from: '3.3 { tr 5 v }.1',
      message: 'Vibrato on a trill',
      read: (score) => [firstNote(score).isTrill, firstNote(score).vibrato],
      before: [true, model.VibratoType.Slight],
      after: [true, model.VibratoType.None],
    },
    'vibrato on one note of a chord': {
      from: '(3.3 { v } 3.2).1',
      message: 'A trill or vibrato on some notes',
      read: (score) => notesOf(score).filter(({ vibrato }) => vibrato !== model.VibratoType.None).length,
      before: 1,
      after: 2,
    },
    'a trill on one note of a chord': {
      from: '(3.3 { tr 5 } 3.2).1',
      message: 'A trill or vibrato on some notes',
      read: (score) => notesOf(score).filter(({ isTrill }) => isTrill).length,
      before: 1,
      after: 2,
    },
    'a dead note without strings': {
      from: `${piano} c4.1`,
      change: (score) => Object.assign(firstNote(score), { isDead: true }),
      message: 'Dead notes on a track without strings',
      read: (score) => firstNote(score).isDead,
      before: true,
      after: false,
    },
    'a circled string number': {
      from: '3.3.1',
      change: (score) => Object.assign(firstNote(score), { showStringNumber: true }),
      message: 'Circled string numbers',
      read: (score) => firstNote(score).showStringNumber,
      before: true,
      after: false,
    },
    'a hidden accidental': {
      from: `${piano} c4.1`,
      change: (score) => Object.assign(firstNote(score), { accidentalMode: model.NoteAccidentalMode.ForceNone }),
      message: 'Accidentals that are hidden',
      read: (score) => firstNote(score).accidentalMode === model.NoteAccidentalMode.ForceNone,
      before: true,
      after: false,
    },
    'another note head': {
      from: `${piano} c4.1`,
      change: (score) => {
        const style = new model.NoteStyle();
        style.noteHead = 57563;
        firstNote(score).style = style;
      },
      message: 'Note heads of another shape',
      read: (score) => firstNote(score).style?.noteHead,
      before: 57563,
      after: undefined,
    },
    'the height of a drum': {
      from: drum('Splash (hit)'),
      message: 'Some drum notes',
      read: ({ tracks }) => tracks[0].percussionArticulations[0].staffLine,
      before: -2,
      after: -3,
    },
    'a hidden chord diagram': {
      from: '\\chord ("E" 0 0 1 2 2 0) { showdiagram false } 3.3.1 { ch "E" }',
      message: 'Hidden names, diagrams and fingerings',
      read: (score) => [firstChord(score).showDiagram, firstChord(score).strings],
      before: [false, [0, 0, 1, 2, 2, 0]],
      after: [true, []],
    },
    'where chord diagrams are shown': {
      from: '\\chord ("E" 0 0 1 2 2 0) 3.3.1 { ch "E" }',
      message: 'Chord diagrams are read back',
      read: ({ stylesheet }) => stylesheet.globalDisplayChordDiagramsInScore,
      before: false,
      after: true,
    },
    'an unused chord diagram': {
      from: '\\chord ("E" 0 0 1 2 2 0) \\chord ("G" 3 0 0 0 2 3) 3.3.1 { ch "E" }',
      message: 'Chord diagrams that no beat uses',
      bar: null,
      read: ({ tracks }) => tracks[0].staves[0].chords?.size,
      before: 2,
      after: 1,
    },
    'a barre over one string': {
      from: '\\chord ("C" x 1 0 2 3 x) { barre 1 } 3.3.1 { ch "C" }',
      message: 'A barre over fewer than two strings',
      read: (score) => firstChord(score).barreFrets,
      before: [1],
      after: [],
    },
    'a sharp sign in a chord name': {
      from: '3.3.1 { ch "F♯m" }',
      message: 'The signs ♯ and ♭',
      read: (score) => firstChord(score).name,
      before: 'F♯m',
      after: 'F#m',
    },
    'a chord without a root': {
      from: '3.3.1 { ch "N.C." txt "own" }',
      message: 'A chord whose name has no root note',
      read: (score) => [firstBeat(score).chord?.name, firstBeat(score).text],
      before: ['N.C.', 'own'],
      after: [undefined, 'N.C.'],
    },
    'lyrics that start in the second line': {
      from: '3.3.1',
      change: (score) => Object.assign(firstBeat(score), { lyrics: ['', 'la'] }),
      message: 'Lyrics are read back in another line',
      read: (score) => firstBeat(score).lyrics,
      before: ['', 'la'],
      after: ['la'],
    },
  };

  test.each(Object.entries(losses))('reports how %s changes when it is read back', async (_name, loss) => {
    const source = fromAlphaTex(loss.from);
    loss.change?.(source);
    expect(loss.read(source)).toEqual(loss.before);
    const { after, issues } = await roundTrip(source);
    expect(loss.read(after)).toEqual(loss.after);
    expect(issues.filter(({ message }) => message.startsWith(loss.message))).toMatchObject([
      { track: loss.track === undefined ? 0 : loss.track, bar: loss.bar === undefined ? 1 : loss.bar, count: 1 },
    ]);
  });

  test('reports a natural harmonic at each fret exactly if it is read back differently', () => {
    for (let fret = 1; fret <= 24; fret++) {
      const score = fromAlphaTex(`${fret}.3 { nh }.1`);
      const { musicXml, issues } = writeMusicXml(score);
      const harmonic = (from: model.Score) => [firstNote(from).harmonicType, firstNote(from).harmonicValue];
      const isKept = JSON.stringify(harmonic(fromMusicXml(musicXml))) === JSON.stringify(harmonic(score));
      expect([fret, issues.some(({ message }) => message.startsWith('Some natural harmonics'))]).toEqual([fret, !isKept]);
    }
  });

  test('lists nothing for a plain tab, and nothing for a score that was read back', async () => {
    const { after, issues } = await roundTrip(
      '\\title "Etude" \\track "Guitar" \\staff {tabs} 3.3.4 5.3.4 r.2 | \\rc 2 (1.1 2.2).2 r.2',
    );
    expect(issues).toEqual([]);
    expect(writeMusicXml(after).issues).toEqual([]);
  });

  const frets = (score: model.Score) =>
    beatsOf(score).map(({ notes }) =>
      notes.map(({ string, fret, isTieDestination }) => `${fret}.${string}${isTieDestination ? ' tied' : ''}`).sort(),
    );
  const mixedUpTie = 'A tie is left out where Riffbook would mix it up with one of the same pitch on another string.';

  test('keeps ties of the same pitch on two strings when the beats list their notes in another order', async () => {
    const { before, after, issues } = await expectSameMusic('(0.1 5.2).2 (-.2 -.1).2');
    expect(frets(after)).toEqual(frets(before));
    // String 6 is the highest one in the model.
    expect(frets(after)).toEqual([
      ['0.6', '5.5'],
      ['0.6 tied', '5.5 tied'],
    ]);
    expect(besidesLayout(issues)).toEqual([]);
  });

  test.each([
    ['(0.1 5.2)', '(-.1 -.2)', '0.6', '5.5'],
    ['(5.6 0.5)', '(-.6 -.5)', '0.2', '5.1'],
  ])('keeps strings and frets of %s held over more than two beats, and reports the ties left out', async (first, next, a, b) => {
    const { after, issues } = await roundTrip(`${first}.2 ${next}.2 | ${next}.1 | ${next}.1`);
    const beats = frets(after);
    expect(beats.map((notes) => notes.map((note) => note.replace(' tied', '')))).toEqual(Array(4).fill([a, b]));
    expect(beats.map((notes) => notes.filter((note) => note.endsWith('tied')).length)).toEqual([0, 2, 1, 1]);
    expect(issues.filter(({ kind }) => kind === 'note')).toEqual([
      { kind: 'note', message: mixedUpTie, track: 0, bar: 2, count: 2 },
    ]);
  });

  test('keeps a long tied chord without the same pitch twice', async () => {
    const { issues } = await expectSameMusic('(0.1 1.2 0.3).2 (-.1 -.2 -.3).2 | (-.3 -.1 -.2).1 | (-.1 -.2 -.3).1');
    expect(besidesLayout(issues)).toEqual([]);
  });

  const twoStaves = (first: string, second: string) =>
    `\\track "P" \\instrument 0 \\staff {score} \\tuning piano \\clef g2 ${first} \\staff {score} \\tuning piano \\clef f4 ${second}`;
  const septuplets = (note: string) => `${`${note}.16 { tu 7 4 } `.repeat(21)} ${note}.4`;
  const triplets = (note: string) => `${note}.8 { tu 3 } `.repeat(12);
  const lostTie = 'A tie into a bar is written, but Riffbook does not read it after some tuplets in an earlier voice or staff.';
  const emptyBeat = 'Riffbook reads an extra empty beat after some tuplets in an earlier voice or staff.';

  test.each([
    ['a second voice', `\\voice 0.1.1 | ${septuplets('0.1')} \\voice 0.6.1 | -.6.1`, true, [lostTie]],
    ['a second voice without a tie', `\\voice 0.1.1 | ${septuplets('0.1')} \\voice 0.6.1 | 0.6.1`, true, [emptyBeat]],
    ['the second staff of a piano', twoStaves(`c5.1 | ${septuplets('c5')}`, 'c3.1 | c3 { t }.1'), true, [lostTie]],
    [
      'a repeated bar of the second staff',
      twoStaves(`c5.1 | ${septuplets('c5')}`, 'c3.1 | \\simile simple r.1'),
      true,
      [shownNotes, emptyBeat],
    ],
    ['a second voice after triplets', `\\voice 0.1.1 | ${triplets('0.1')} \\voice 0.6.1 | -.6.1`, false, []],
    ['a second staff after triplets', twoStaves(`c5.1 | ${triplets('c5')}`, 'c3.1 | c3 { t }.1'), false, []],
  ])('reports an extra empty beat and a lost tie in %s only if there is one', async (_name, alphaTex, isExtra, expected) => {
    const { before, after, issues } = await roundTrip(alphaTex);
    const lastVoice = (score: model.Score) => score.tracks[0].staves.at(-1)!.bars[1].voices.at(-1)!.beats;
    const ties = (score: model.Score) => lastVoice(score).flatMap(({ notes }) => notes.map((note) => note.isTieDestination));
    expect(lastVoice(after)[0].isEmpty).toBe(isExtra);
    expect(ties(after).some(Boolean)).toBe(!expected.includes(lostTie) && ties(before).some(Boolean));
    expect(besidesLayout(issues)).toEqual(expected);
  });

  test.each([
    ['c#', 'Snare (hit)', 3, 4],
    ['cb', 'Kick (hit)', 8, 7],
    ['f#', 'Snare (hit)', 3, 3],
    ['c', 'Snare (hit)', 3, 3],
    ['c', 'Kick (hit)', 8, 8],
  ])('reports the height of a drum in %s major only if the key changes it: %s', async (key, name, line, readBack) => {
    const { before, after, issues } = await roundTrip(
      `\\track "D" \\instrument percussion \\articulation defaults \\ks ${key} "${name}".1 | \\ks c "${name}".1`,
    );
    const heights = (score: model.Score) =>
      notesOf(score).map((note) => score.tracks[0].percussionArticulations[note.percussionArticulation].staffLine);
    expect([heights(before), heights(after)]).toEqual([[line, line], [readBack, readBack]]);
    expect(issues.filter(({ message }) => message.startsWith('Some drum notes'))).toHaveLength(line === readBack ? 0 : 1);
  });

  test.each([
    ['leaves out and reports a tie between different drums', '("Kick (hit)" "Crash high (hit)").2 ("Crash high (hit)" {t}).2', 0, false],
    ['keeps a tie between the same drums', '("Kick (hit)" "Crash high (hit)").2 ("Kick (hit)" {t} "Crash high (hit)" {t}).2', 2, true],
  ])('%s', async (_name, beats, ties, isKept) => {
    const { before, after, musicXml, issues } = await roundTrip(
      `\\track "D" \\instrument percussion \\articulation defaults ${beats}`,
    );
    const tiedSounds = (score: model.Score) =>
      notesOf(score).flatMap((note) => (note.isTieDestination ? [[note.tieOrigin?.realValue, note.realValue]] : []));
    expect(tiedSounds(before).every(([from, to]) => from === to)).toBe(isKept);
    expect(tiedSounds(after)).toEqual(isKept ? tiedSounds(before) : []);
    expect(notesOf(after).map(({ realValue }) => realValue)).toEqual(notesOf(before).map(({ realValue }) => realValue));
    expect(count(musicXml, '<tie type="start"/>')).toBe(ties);
    expect(count(musicXml, '<tie type="stop"/>')).toBe(ties);
    expect(issues.filter(({ kind }) => kind === 'note')).toEqual(
      isKept
        ? []
        : [{ kind: 'note', message: 'A tie between two different drums is left out.', track: 0, bar: 1, count: 1 }],
    );
  });

  test('does not write a score without tracks', () => {
    expect(() => writeMusicXml(new model.Score())).toThrow('without tracks');
  });

  test('writes the same file again after it was read back', async () => {
    const { after, musicXml } = await roundTrip(`
      \\title "Etude" \\tempo 90 \\ts 3 4 \\ks g
      0.6.8 2.5 { h }.8 3.5.8 (0.2 0.3).8 3.1.8 { tu 3 } 5.1.8 { tu 3 } 3.1.8 { tu 3 } | r.4 7.3 { b (0 4) }.2 | r.1`);
    const again = writeMusicXml(after);
    expect(describeScore(fromMusicXml(again.musicXml))).toEqual(describeScore(after));
    expect(plain(again.musicXml)).toBe(plain(musicXml));
  });
});
