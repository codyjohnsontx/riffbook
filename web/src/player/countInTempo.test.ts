// The count-in at a change of tempo, heard through alphaTab's own player.
// The player is given a stand-in for the sound card, so it runs here as it
// does in the browser, without sound.
import * as alphaTab from '@coderline/alphatab';
import { expect, test } from 'vitest';
import { moveTempoChangesAhead, readScore } from './engine.ts';

alphaTab.Logger.logLevel = alphaTab.LogLevel.None;

/** Something alphaTab's player listens to. */
function emitter<T = void>() {
  const listeners = new Set<(value: T) => void>();
  return {
    on(listener: (value: T) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    off: (listener: (value: T) => void) => void listeners.delete(listener),
    trigger: (value: T) => listeners.forEach((each) => each(value)),
  };
}

/** A sound card that plays nothing, and says how much it was given to play. */
function silentOutput(sampleRate: number) {
  const output = {
    sampleRate,
    given: 0,
    ready: emitter(),
    samplesPlayed: emitter<number>(),
    sampleRequest: emitter(),
    open: () => output.ready.trigger(),
    play() {},
    pause() {},
    destroy() {},
    activate() {},
    resetSamples() {},
    addSamples(samples: Float32Array) {
      output.given += samples.length / 2;
    },
    enumerateOutputDevices: () => Promise.resolve([]),
    setOutputDevice: () => Promise.resolve(),
    getOutputDevice: () => Promise.resolve(null),
  };
  return output;
}

// Four beats to the bar: 120 beats a minute in bar 1, 60 from bar 2, 160 from bar 4.
const tab = `\\tempo 120
.
\\ts 4 4 :4 3.3 3.3 3.3 3.3 | \\tempo 60 3.3 3.3 3.3 3.3 | 3.3 3.3 3.3 3.3 | \\tempo 160 3.3 3.3 3.3 3.3`;

/**
 * How long a click of the count-in lasts at full speed, in milliseconds, when Play is pressed at the
 * start of a bar counted from 1, at a speed and on a sound card of a given sample rate. One number
 * when every click heard lasts as long, which is how a count-in should be.
 */
function countInClick(bar: number, speed = 1, sampleRate = 44100) {
  const score = readScore(new TextEncoder().encode(tab), 'alphatex');
  const file = new alphaTab.midi.MidiFile();
  const generator = new alphaTab.midi.MidiFileGenerator(score, new alphaTab.Settings(), new alphaTab.midi.AlphaSynthMidiFileHandler(file));
  generator.generate();
  moveTempoChangesAhead(file);

  const output = silentOutput(sampleRate);
  const player = new alphaTab.synth.AlphaSynth(output as unknown as alphaTab.synth.ISynthOutput, 500);
  const clicks = new Set<number>();
  let heard = 0;
  player.midiEventsPlayedFilter = [alphaTab.midi.MidiEventType.AlphaTabMetronome];
  player.midiEventsPlayed.on((played) => {
    for (const event of played.events) {
      if (event instanceof alphaTab.midi.AlphaTabMetronomeEvent) {
        clicks.add(Math.round(event.metronomeDurationInMilliseconds));
        heard += 1;
      }
    }
  });
  player.loadMidiFile(file);
  player.countInVolume = 1;
  player.playbackSpeed = speed;
  player.tickPosition = generator.tickLookup.masterBars[bar - 1].start;
  player.play();
  // The player makes sound when asked for it, and reports a click once the sound card has played it.
  for (let asked = 0; asked < 2000 && heard < 3; asked++) {
    output.given = 0;
    output.sampleRequest.trigger();
    output.samplesPlayed.trigger(output.given);
  }
  player.destroy();
  return [...clicks];
}

test.each([
  [1, 500],
  // The tempo changes at the start of these bars.
  [2, 1000],
  [3, 1000],
  [4, 375],
])('the count-in before bar %i has a click every %i milliseconds, the tempo of that bar', (bar, beat) => {
  expect(countInClick(bar)).toEqual([beat]);
});

// The player takes the tab in steps of 64 samples, which are longest at the highest speed and on a slow sound card.
test.each([
  [0.25, 48000],
  [1.5, 44100],
  [1.5, 22050],
])('at %f times the speed on a sound card of %i samples a second, the count-in still has the tempo of its bar', (speed, sampleRate) => {
  expect(countInClick(2, speed, sampleRate)).toEqual([1000]);
  expect(countInClick(4, speed, sampleRate)).toEqual([375]);
});

test('a change of tempo is moved ahead by 5 milliseconds of the tempo before it, and the first one stays', () => {
  const score = readScore(new TextEncoder().encode(tab), 'alphatex');
  const file = new alphaTab.midi.MidiFile();
  new alphaTab.midi.MidiFileGenerator(score, new alphaTab.Settings(), new alphaTab.midi.AlphaSynthMidiFileHandler(file)).generate();
  const changes = () =>
    file.events.filter((event) => event instanceof alphaTab.midi.TempoChangeEvent).map((event) => [event.tick, event.beatsPerMinute]);
  const bar = 4 * file.division;
  expect(changes()).toEqual([[0, 120], [bar, 60], [3 * bar, 160]]);

  moveTempoChangesAhead(file);

  // At 120 beats a minute a tick is 0.52 milliseconds, at 60 it is 1.04.
  expect(changes()).toEqual([[0, 120], [bar - 10, 60], [3 * bar - 5, 160]]);
  // Still in the order they are played in.
  const ticks = file.events.map((event) => event.tick);
  expect(ticks).toEqual([...ticks].sort((left, right) => left - right));
});
