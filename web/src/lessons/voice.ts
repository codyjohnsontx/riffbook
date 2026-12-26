// The voice that reads a lesson aloud. The lesson page knows only the
// Narrator below. The one made here plays recordings: each voice is a folder
// in public/voices with a list of the sentences it has recorded, and
// public/voices/voices.json lists the voices. So a voice is replaced, added
// or taken away by changing those files, and no code changes.
//
// Only the chosen voice is fetched, and of it only the sentences of the
// lesson that is open. A sentence without a recording is shown as timed text.
// The browser's own speech is never used.

/** One voice of public/voices/voices.json. */
export type Voice = {
  id: string;
  name: string;
  /** Said beside the name, such as "American". */
  accent?: string;
  /** Where the list of this voice's recordings is, counted from the folder of voices.json. */
  recordings: string;
};

/** How a sentence went: read out, or shown as timed text because it has no recording or the browser gives no sound. */
export type Spoken = 'spoken' | 'missing' | 'blocked';

/** What reads the sentences of a lesson aloud. */
export type Narrator = {
  /** Called inside the press that starts a lesson: a browser lets sound begin only there. */
  unlock(): void;
  /** Fetches what a voice has recorded of these sentences. With null there is no voice, and nothing is fetched. */
  load(voice: Voice | null, sentences: string[]): Promise<void>;
  /** How long the recording of a sentence is, in seconds, or null when there is none. */
  seconds(sentence: string): number | null;
  /** Reads a sentence from its start and tells `ended` at its end. When it cannot be read, `ended` is not told. */
  speak(sentence: string, ended: () => void): Spoken;
  pause(): void;
  resume(): void;
  /** A muted sentence still runs to its end, so the lesson keeps its timing. */
  setMuted(muted: boolean): void;
  /** Stops the sentence being read. Its `ended` is not told. */
  cancel(): void;
  /** Lets go of the sound output. */
  close(): void;
};

const VOICES_FOLDER = '/voices/';
const CHOSEN_KEY = 'riffbook-lesson-voice';

/** How long the browser gets to start the sound before a lesson goes on as timed text. */
const UNLOCK_WAIT_MS = 1000;

function isVoice(value: unknown): value is Voice {
  const voice = value as Partial<Voice> | null;
  return (
    typeof voice === 'object' &&
    voice !== null &&
    typeof voice.id === 'string' &&
    typeof voice.name === 'string' &&
    typeof voice.recordings === 'string'
  );
}

/** The voices that are installed. None when the list is missing or cannot be read. */
export async function loadVoices(signal?: AbortSignal): Promise<Voice[]> {
  try {
    const response = await fetch(`${VOICES_FOLDER}voices.json`, { signal });
    if (!response.ok) {
      return [];
    }
    const list = (await response.json()) as { voices?: unknown };
    return Array.isArray(list.voices) ? list.voices.filter(isVoice) : [];
  } catch {
    return [];
  }
}

/** The voice chosen on this device before, or the first of the list. Null when there are none. */
export function chosenVoice(voices: Voice[]): Voice | null {
  let id: string | null = null;
  try {
    id = localStorage.getItem(CHOSEN_KEY);
  } catch {
    // Without storage the choice lasts until the page is closed.
  }
  return voices.find((voice) => voice.id === id) ?? voices[0] ?? null;
}

export function keepChosenVoice(voice: Voice) {
  try {
    localStorage.setItem(CHOSEN_KEY, voice.id);
  } catch {
    // See chosenVoice.
  }
}

/** How long a sentence without a recording stays up: about 150 words a minute, and a breath. */
export function readingSeconds(sentence: string) {
  const words = sentence.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1.8, words * 0.4 + 0.5);
}

/** The recordings of one voice, by the exact sentence. A sentence that was reworded has none until it is recorded again. */
type Recordings = { sentences?: Record<string, { file?: unknown } | undefined> };

/**
 * A narrator that plays recordings through one audio context. A pause holds
 * the context, so the sentence carries on from the same word. Mute turns the
 * volume to nothing and lets the recording run.
 */
export function createNarrator(): Narrator {
  let context: AudioContext | null = null;
  let gain: GainNode | null = null;
  /** The decoded recordings of each voice fetched so far, by sentence. */
  const clips = new Map<string, Map<string, AudioBuffer>>();
  let voiceId: string | null = null;
  let source: AudioBufferSourceNode | null = null;
  let muted = false;
  let paused = false;
  /** The browser would not start the sound. */
  let blocked = false;

  async function fetchClip(output: AudioContext, url: string) {
    const response = await fetch(url);
    // A server that answers every unknown address with the app's page says 200 for a missing file.
    if (!response.ok || response.headers.get('Content-Type')?.includes('text/html')) {
      throw new Error(`${url} is missing`);
    }
    return output.decodeAudioData(await response.arrayBuffer());
  }

  function cancel() {
    const playing = source;
    source = null;
    if (playing) {
      playing.onended = null;
      try {
        playing.stop();
      } catch {
        // It had not started.
      }
      playing.disconnect();
    }
  }

  return {
    unlock() {
      paused = false;
      if (typeof AudioContext === 'undefined') {
        return;
      }
      if (!context) {
        context = new AudioContext();
        gain = context.createGain();
        gain.gain.value = muted ? 0 : 1;
        gain.connect(context.destination);
      }
      void context.resume().catch(() => {});
    },

    async load(voice, sentences) {
      voiceId = voice?.id ?? null;
      const output = context;
      if (!voice || !output) {
        return;
      }
      const known = clips.get(voice.id) ?? new Map<string, AudioBuffer>();
      clips.set(voice.id, known);
      try {
        const listUrl = new URL(voice.recordings, new URL(VOICES_FOLDER, location.href));
        const response = await fetch(listUrl);
        if (!response.ok) {
          throw new Error('The voice has no list of recordings');
        }
        const list = (await response.json()) as Recordings;
        const wanted = sentences.filter((sentence) => !known.has(sentence));
        await Promise.allSettled(
          wanted.map(async (sentence) => {
            const file = list.sentences?.[sentence]?.file;
            if (typeof file === 'string') {
              known.set(sentence, await fetchClip(output, new URL(file, listUrl).href));
            }
          }),
        );
      } catch {
        // Without its list a voice has no recordings, and every sentence is timed text.
      }
      if (!paused) {
        await Promise.race([
          output.resume().catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, UNLOCK_WAIT_MS)),
        ]);
        blocked = !paused && output.state !== 'running';
      }
    },

    seconds(sentence) {
      return (voiceId && clips.get(voiceId)?.get(sentence)?.duration) || null;
    },

    speak(sentence, ended) {
      cancel();
      const clip = voiceId ? clips.get(voiceId)?.get(sentence) : undefined;
      if (!clip || !context || !gain) {
        return 'missing';
      }
      if (blocked) {
        return 'blocked';
      }
      const playing = context.createBufferSource();
      playing.buffer = clip;
      playing.connect(gain);
      playing.onended = () => {
        if (source === playing) {
          source = null;
          ended();
        }
      };
      source = playing;
      playing.start();
      return 'spoken';
    },

    pause() {
      paused = true;
      void context?.suspend().catch(() => {});
    },

    resume() {
      paused = false;
      void context?.resume().catch(() => {});
    },

    setMuted(next) {
      muted = next;
      if (gain) {
        gain.gain.value = next ? 0 : 1;
      }
    },

    cancel,

    close() {
      cancel();
      void context?.close().catch(() => {});
      context = null;
      gain = null;
    },
  };
}
