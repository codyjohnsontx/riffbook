// A page for looking at the playing screen by itself, served by the dev
// server at /player.html. It needs no API and no sign-in: it opens the
// self-written test files in this folder inside the same frame the app uses.
// The production build does not include it.
import * as alphaTab from '@coderline/alphatab';
import { StrictMode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { TabFile } from '../app/api.ts';
import { Faceplate } from '../look/Faceplate.tsx';
import { GlassDisplay } from '../look/GlassDisplay.tsx';
import { LitButton } from '../look/LitButton.tsx';
import fourToEight from './fixtures/four-to-eight.alphatex?raw';
import { longStudy } from './fixtures/long-study.ts';
import porchSteps from './fixtures/porch-steps.alphatex?raw';
import { readScore } from './engine.ts';
import { TabView } from './TabView.tsx';
import '../look/tokens.css';
import '../look/look.css';
import '../app/App.css';
import './player-page.css';

const text = (alphaTex: string): TabFile => ({ bytes: new TextEncoder().encode(alphaTex), format: 'alphatex' });

// The same music saved as a Guitar Pro 7 file, to show a binary file being read.
function guitarPro(alphaTex: string): TabFile {
  const score = readScore(text(alphaTex).bytes, 'alphatex');
  return { bytes: new alphaTab.exporter.Gp7Exporter().export(score, new alphaTab.Settings()), format: 'gp' };
}

type Example = { title: string; instruments: string; tunings: string; file: () => TabFile };

const EXAMPLES: Example[] = [
  { title: 'Porch Steps', instruments: 'Guitar, Bass, Piano', tunings: 'Standard', file: () => text(porchSteps) },
  {
    title: 'Porch Steps GP',
    instruments: 'Guitar, Bass, Piano',
    tunings: 'Standard',
    file: () => guitarPro(porchSteps),
  },
  {
    title: 'Four to Eight',
    instruments: 'Ukulele, Bass, Guitar',
    tunings: 'Four to eight strings',
    file: () => text(fourToEight),
  },
  { title: 'Long Study', instruments: 'Guitar', tunings: 'Standard', file: () => text(longStudy(180)) },
  {
    title: 'Damaged file',
    instruments: 'Guitar',
    tunings: 'Standard',
    file: () => ({ bytes: guitarPro(porchSteps).bytes.slice(0, 700), format: 'gp' }),
  },
];

function PlayerPage() {
  // player.html#3 opens the fourth file straight away.
  const [open, setOpen] = useState(() => Math.min(EXAMPLES.length - 1, Number(location.hash.slice(1)) || 0));
  const example = EXAMPLES[open];
  const file = useMemo(() => example.file(), [example]);

  return (
    <Faceplate className="frame">
      {/* At phone width the app shows the open tab alone, and so does this page. Pick a file there with #0 to #4. */}
      <div className="columns tab-open">
        <aside className="sidebar" aria-label="Test files">
          <h1 className="brand">Playing screen</h1>
          <GlassDisplay className="sidebar-body">
            <div className="examples">
              {EXAMPLES.map((each, i) => (
                <LitButton key={each.title} pressed={i === open} onClick={() => setOpen(i)}>
                  {each.title}
                </LitButton>
              ))}
            </div>
          </GlassDisplay>
          <p>Self-written test files.</p>
        </aside>
        <div className="stage">
          <main className="tab-view">
            <TabView
              key={open}
              title={example.title}
              artist="Riffbook fixtures"
              instruments={example.instruments}
              tunings={example.tunings}
              file={file}
              tabId={`player-page-${open}`}
            />
          </main>
        </div>
      </div>
    </Faceplate>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PlayerPage />
  </StrictMode>,
);
