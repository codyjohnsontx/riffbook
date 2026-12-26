// A page for looking at the lessons by themselves, served by the dev server
// at /lessons-page.html. It is not called lessons.html, because the dev
// server would then answer the app's own address /lessons with it.
// It needs no API and no sign-in: it opens the saved
// lessons inside the same frame the app uses, and two more that show what
// the page says when a lesson names things Riffbook does not have, or cannot
// be loaded. The production build does not include it.
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Faceplate } from '../look/Faceplate.tsx';
import { GlassDisplay } from '../look/GlassDisplay.tsx';
import { LitButton } from '../look/LitButton.tsx';
import { LESSONS } from './catalog.ts';
import type { LessonEntry } from './catalog.ts';
import unknownNames from './fixtures/unknown-names.lesson.txt?url';
import { LessonView } from './LessonView.tsx';
import '../look/tokens.css';
import '../look/look.css';
import '../app/App.css';
import '../player/player-page.css';

const EXAMPLES: LessonEntry[] = [
  ...LESSONS,
  {
    id: 'unknown-names',
    title: 'Unknown names',
    kind: 'Check',
    blurb: 'A lesson that asks for things Riffbook does not have.',
    file: unknownNames,
  },
  {
    id: 'missing-file',
    title: 'Missing file',
    kind: 'Check',
    blurb: 'A lesson whose file is not there.',
    file: '/lesson-files/not-there.lesson.txt',
  },
];

function LessonsPage() {
  // lessons-page.html#2 opens the third lesson straight away.
  const [open, setOpen] = useState(() => Math.min(EXAMPLES.length - 1, Number(location.hash.slice(1)) || 0));
  const entry = EXAMPLES[open];

  return (
    <Faceplate className="frame">
      {/* At phone width the app shows the open lesson alone, and so does this page. Pick a lesson there with #0 to #4. */}
      <div className="columns tab-open">
        <aside className="sidebar" aria-label="Lessons">
          <h1 className="brand">Lessons</h1>
          <GlassDisplay className="sidebar-body">
            <div className="examples">
              {EXAMPLES.map((each, i) => (
                <LitButton key={each.id} pressed={i === open} onClick={() => setOpen(i)}>
                  {each.kind === 'Check' ? each.title : each.kind}
                </LitButton>
              ))}
            </div>
          </GlassDisplay>
          <p>Saved lessons and two checks.</p>
        </aside>
        <div className="stage">
          <main className="tab-view lesson">
            <LessonView key={entry.id} entry={entry} />
          </main>
        </div>
      </div>
    </Faceplate>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LessonsPage />
  </StrictMode>,
);
