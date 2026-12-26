// The Export key in the open tab's header and the window of formats it opens.
import { useEffect, useId, useRef, useState } from 'react';
import type { FocusEvent } from 'react';
import { GlassDisplay } from '../look/GlassDisplay.tsx';
import { LitButton } from '../look/LitButton.tsx';
import { SoftKey } from '../look/SoftKey.tsx';
import { EXPORT_FORMATS } from './exporters.ts';
import type { ExportFormat } from './exporters.ts';
import { exportFileName } from './fileName.ts';
import type { Score } from './notes.ts';
import { saveFile } from './saveFile.ts';
import './export.css';

type ExportMenuProps = {
  score: Score;
  /** The tab's title, which the file is named after. */
  title: string;
};

/**
 * A key that opens a list of file formats. Choosing one makes the file in the
 * browser and downloads it, named after the tab. Each format says what a file
 * of it is for, and what it loses when it loses something.
 */
export function ExportMenu({ score, title }: ExportMenuProps) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const key = useRef<HTMLButtonElement>(null);
  const id = useId();

  // A press anywhere else closes the list, and so does Escape wherever the focus is.
  useEffect(() => {
    if (!open) {
      return;
    }
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        key.current?.focus();
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    // While capturing, so this Escape closes the list and does nothing else on the page.
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  function toggle() {
    setDone(null);
    setProblem(null);
    setOpen(!open);
  }

  // The keyboard moving on past the list closes it too.
  function closeWhenLeft(event: FocusEvent) {
    if (event.relatedTarget instanceof Node && !root.current?.contains(event.relatedTarget)) {
      setOpen(false);
    }
  }

  function exportAs(format: ExportFormat) {
    const name = exportFileName(title, format.extension);
    try {
      saveFile(format.write(score), name, format.mime);
    } catch {
      setProblem(`Riffbook could not make the ${format.name} file.`);
      return;
    }
    setProblem(null);
    setDone(`Exported ${name}`);
    setOpen(false);
    key.current?.focus();
  }

  return (
    <div ref={root} className="export" onBlur={closeWhenLeft}>
      <LitButton ref={key} expanded={open} controls={`${id}-formats`} onClick={toggle}>
        Export
      </LitButton>
      <div id={`${id}-formats`} className="export-panel" role="group" aria-label="Export formats" hidden={!open}>
        <GlassDisplay status={<span className="quiet">Export as</span>}>
          <ul className="export-formats">
            {EXPORT_FORMATS.map((format) => (
              <li key={format.id}>
                <SoftKey describedBy={`${id}-${format.id}`} onClick={() => exportAs(format)}>
                  {format.name}
                </SoftKey>
                <p id={`${id}-${format.id}`}>
                  <span className="quiet">
                    {format.about} <span className="as-typed">.{format.extension}</span>
                  </span>
                  {format.loses && <span className="export-loses">{format.loses}</span>}
                </p>
              </li>
            ))}
          </ul>
          {problem && <p role="alert">{problem}</p>}
        </GlassDisplay>
      </div>
      <span className="unseen" role="status">
        {done}
      </span>
    </div>
  );
}
