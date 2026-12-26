// The parts a lesson is written with, defined for OpenUI. This is the whole
// vocabulary: a lesson uses these ten names and nothing else. What it gives
// them are names (a scale, a chord, an exercise, bar numbers), never frets:
// the frets are worked out in ../theory.
//
// The small parts (Scale, Chord, Mark, Shared, Bars, Listen) draw nothing
// themselves. Fretboard and Score get them as plain descriptions and draw
// them (see parts.ts).
import { z } from 'zod';
import { LessonFretboard } from './LessonFretboard.tsx';
import { LessonScore } from './LessonScore.tsx';
import { createLibrary, defineComponent } from './openui.ts';

/** Shown when one of the small parts is written by itself and not inside the part that draws it. */
function Loose({ name, parent }: { name: string; parent: string }) {
  return (
    <p className="lesson-problem as-typed" role="alert">
      {name} only works inside {parent}.
    </p>
  );
}

const Scale = defineComponent({
  name: 'Scale',
  description:
    'A scale shape for a Fretboard, named, never given as frets. root is a note name such as "A" or "Bb". kind is one of: major, natural minor, major pentatonic, minor pentatonic, blues. position is the fret under the first finger, 0 for open position.',
  props: z.object({ root: z.string(), kind: z.string(), position: z.number() }),
  component: () => <Loose name="Scale" parent="a Fretboard" />,
});

const Chord = defineComponent({
  name: 'Chord',
  description:
    'An open chord shape for a Fretboard, by name: "C", "D", "Dm", "E", "Em", "G", "A" or "Am". The frets are worked out by the app.',
  props: z.object({ name: z.string() }),
  component: () => <Loose name="Chord" parent="a Fretboard" />,
});

const Mark = defineComponent({
  name: 'Mark',
  description:
    'Points at one note on a Fretboard by its name, such as "C". Every place of that note in the shapes shown gets a ring. label says why in a few words.',
  props: z.object({ note: z.string(), label: z.string().optional() }),
  component: () => <Loose name="Mark" parent="a Fretboard" />,
});

const Shared = defineComponent({
  name: 'Shared',
  description:
    'Rings the fretted notes two chords have in common on a Fretboard: the fingers that can stay down during the change. first and second are chord names.',
  props: z.object({ first: z.string(), second: z.string(), label: z.string().optional() }),
  component: () => <Loose name="Shared" parent="a Fretboard" />,
});

const Fretboard = defineComponent({
  name: 'Fretboard',
  description:
    'A guitar neck. shows lists what is drawn on it: Scale, Chord, Mark and Shared statements. While a Score plays, the sounding notes light up here.',
  props: z.object({
    shows: z.array(z.union([Scale.ref, Chord.ref, Mark.ref, Shared.ref])),
    title: z.string().optional(),
  }),
  component: ({ props }) => <LessonFretboard shows={props.shows} title={props.title} />,
});

const Bars = defineComponent({
  name: 'Bars',
  description:
    'Points at a range of bars in a Score, counted from 1, both ends included. label says why in a few words.',
  props: z.object({ from: z.number(), to: z.number(), label: z.string().optional() }),
  component: () => <Loose name="Bars" parent="a Score" />,
});

const Listen = defineComponent({
  name: 'Listen',
  description:
    'Plays a range of bars of a Score once, after the sentence it belongs to. The next sentence waits until it has finished.',
  props: z.object({ from: z.number(), to: z.number() }),
  component: () => <Loose name="Listen" parent="a Score" />,
});

const Score = defineComponent({
  name: 'Score',
  description:
    'Tab and sheet music of a stored exercise, with keys to play and practise it. exercise is its id: "pentatonic-climb", "am-c-change" or "gravel-road". parts lists Bars and Listen statements. level picks an easier version by name when the exercise has levels.',
  props: z.object({
    exercise: z.string(),
    parts: z.array(z.union([Bars.ref, Listen.ref])).optional(),
    level: z.string().optional(),
  }),
  component: ({ props, statementId }) => (
    <LessonScore exercise={props.exercise} parts={props.parts} level={props.level} statementId={statementId} />
  ),
});

const Tip = defineComponent({
  name: 'Tip',
  description: 'A short practice instruction that stays on the screen after the lesson has finished talking.',
  props: z.object({ text: z.string() }),
  component: ({ props }) => (
    <section className="lesson-card lesson-tip" aria-label="Your turn">
      <h3 className="lesson-card-title">Your turn</h3>
      <p className="as-typed">{props.text}</p>
    </section>
  ),
});

const Lesson = defineComponent({
  name: 'Lesson',
  description: 'The page of one lesson: a column of Fretboard, Score and Tip.',
  props: z.object({ children: z.array(z.union([Fretboard.ref, Score.ref, Tip.ref])) }),
  component: ({ props, renderNode }) => <div className="lesson-column">{renderNode(props.children)}</div>,
});

export const library = createLibrary({
  id: 'riffbook-lessons',
  root: 'Lesson',
  components: [Lesson, Fretboard, Scale, Chord, Mark, Shared, Score, Bars, Listen, Tip],
});

/** The names of the parts, for the message about a part a lesson uses that is not one of them. */
export const PART_NAMES = Object.keys(library.components);
