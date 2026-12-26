// A page for looking at the shared pieces by themselves, served by the dev
// server at /pieces.html. The production build does not include it.
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Faceplate } from './Faceplate.tsx';
import { Field } from './Field.tsx';
import { GlassDisplay } from './GlassDisplay.tsx';
import { Knob } from './Knob.tsx';
import { LitButton } from './LitButton.tsx';
import { PlayKey } from './PlayKey.tsx';
import { Selector } from './Selector.tsx';
import { SoftKey } from './SoftKey.tsx';
import './tokens.css';
import './look.css';
import '../app/App.css';
import './pieces-page.css';

function Pieces() {
  const [notes, setNotes] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [presses, setPresses] = useState(0);
  const [speed, setSpeed] = useState(80);
  const [track, setTrack] = useState('guitar');
  const [typed, setTyped] = useState('');

  return (
    <main className="centered">
      <Faceplate className="narrow">
        <h1 className="brand">Pieces</h1>
        <GlassDisplay status="Glass display">
          <p>Notes are {notes ? 'on' : 'off'}.</p>
          <p className="quiet">The plain key was pressed {presses} times.</p>
          <div className="pieces-row">
            <SoftKey onClick={() => setPresses(presses + 1)}>Soft key</SoftKey>
            <SoftKey label="More" onClick={() => setPresses(presses + 1)}>
              <span className="more-dots" aria-hidden="true" />
            </SoftKey>
            <SoftKey pressed={notes} onClick={() => setNotes(!notes)}>
              Toggle
            </SoftKey>
            <SoftKey disabled onClick={() => {}}>
              Off
            </SoftKey>
          </div>
        </GlassDisplay>
        <Field label="Field" placeholder="Field" value={typed} onChange={setTyped} />
        <div className="pieces-row">
          <LitButton pressed={notes} onClick={() => setNotes(!notes)}>
            Notes
          </LitButton>
          <LitButton onClick={() => setPresses(presses + 1)}>Plain key</LitButton>
          <LitButton href="/pieces.html">Link key</LitButton>
          <LitButton disabled onClick={() => {}}>
            Off
          </LitButton>
        </div>
        <div className="pieces-row">
          <PlayKey playing={playing} onClick={() => setPlaying(!playing)} />
          <PlayKey playing={false} disabled onClick={() => {}} />
        </div>
        <div className="pieces-row">
          <Selector
            name="Track"
            value={track}
            options={[
              { value: 'guitar', label: 'Guitar' },
              { value: 'bass', label: 'Bass' },
            ]}
            onChange={setTrack}
          />
        </div>
        <div className="pieces-row">
          <Knob name="Speed %" value={speed} min={50} max={100} step={5} onChange={setSpeed} />
        </div>
      </Faceplate>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Pieces />
  </StrictMode>,
);
