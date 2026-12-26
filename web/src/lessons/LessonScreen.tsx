// The right column for the lessons: the list of them, and one that is open.
// Only the list is part of the first page load. The page of a lesson, with
// OpenUI and alphaTab, is fetched when a lesson is opened.
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { GlassDisplay } from '../look/GlassDisplay.tsx';
import { LitButton } from '../look/LitButton.tsx';
import { findLesson, LESSONS } from './catalog.ts';
import type { LessonEntry } from './catalog.ts';
import './lesson-list.css';

/** The list of saved lessons. */
export function LessonList() {
  return (
    <main className="tab-view">
      <h2 className="screen-title">Lessons</h2>
      <GlassDisplay className="lesson-list-window">
        <ul className="lesson-list" aria-label="Lessons">
          {LESSONS.map((lesson) => (
            <li key={lesson.id} className="lesson-row">
              <Link className="lesson-link" to={`/lessons/${lesson.id}`}>
                {lesson.title}
              </Link>
              <span className="quiet">{lesson.kind}</span>
              <span className="quiet as-typed">{lesson.blurb}</span>
            </li>
          ))}
        </ul>
        <p className="quiet as-typed lesson-list-note">
          Each lesson is read out one sentence at a time. Every exercise in them was written for Riffbook.
        </p>
      </GlassDisplay>
    </main>
  );
}

type State =
  | { status: 'loading' }
  | { status: 'ready'; view: typeof import('./LessonView.tsx') }
  /** The lesson page's own files did not load. After a new release only a fresh page knows their addresses. */
  | { status: 'noScreen' };

function OpenLesson({ entry }: { entry: LessonEntry }) {
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    let gone = false;
    import('./LessonView.tsx').then(
      (view) => !gone && setState({ status: 'ready', view }),
      () => !gone && setState({ status: 'noScreen' }),
    );
    return () => {
      gone = true;
    };
  }, []);

  if (state.status === 'ready') {
    return (
      <main className="tab-view lesson">
        <state.view.LessonView entry={entry} />
      </main>
    );
  }
  if (state.status === 'loading') {
    return (
      <main className="tab-view" aria-busy="true">
        <GlassDisplay>
          <p className="quiet">Opening the lesson.</p>
        </GlassDisplay>
      </main>
    );
  }
  return (
    <main className="tab-view">
      <GlassDisplay>
        <p role="alert">Riffbook could not load the lesson page.</p>
      </GlassDisplay>
      <div className="player-keys">
        <LitButton onClick={() => location.reload()}>Try again</LitButton>
      </div>
    </main>
  );
}

/** The right column for an open lesson. Opening another lesson starts it afresh. */
export function LessonScreen() {
  const { lessonId = '' } = useParams();
  const entry = findLesson(lessonId);
  if (!entry) {
    return (
      <main className="tab-view">
        <GlassDisplay>
          <p role="alert">This lesson does not exist.</p>
        </GlassDisplay>
        <div className="player-keys">
          <LitButton to="/lessons">All lessons</LitButton>
        </div>
      </main>
    );
  }
  return <OpenLesson key={entry.id} entry={entry} />;
}
