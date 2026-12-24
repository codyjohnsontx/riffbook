import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useNavigate } from 'react-router';
import { ApiError, ServerUnreachableError } from '../app/api.ts';
import { Field } from '../look/Field.tsx';
import { GlassDisplay } from '../look/GlassDisplay.tsx';
import { LitButton } from '../look/LitButton.tsx';
import { SoftKey } from '../look/SoftKey.tsx';
import { TabRow } from './TabRow.tsx';
import { findTabs, importTab, INSTRUMENTS, listTabs, MAX_FILE_BYTES, TOO_LARGE } from './tabs.ts';
import type { Instrument, Tab } from './tabs.ts';
import './library.css';

type Load = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; tabs: Tab[] };

/** How often the library checks whether a new day has begun. */
const CHECK_DAY_EVERY_MS = 60_000;

/** The file being imported now. `sent` runs from 0 to 1 as the file leaves the device. */
type Progress = { name: string; position: number; count: number; sent: number };

type Outcome = { name: string; imported: boolean; text: string };

function refusal(error: unknown) {
  if (error instanceof ApiError) {
    // A 413 without a reason comes from a gateway in front of the API.
    return error.detail ?? (error.status === 413 ? TOO_LARGE : 'Riffbook could not import this file.');
  }
  if (error instanceof ServerUnreachableError) {
    return 'The server did not answer. Try again.';
  }
  return 'Riffbook could not import this file.';
}

function count(shown: number, all: number) {
  const tabs = all === 1 ? '1 tab' : `${all} tabs`;
  return shown === all ? tabs : `${shown} of ${tabs}`;
}

/**
 * The library: search, the instrument filter and Import on the faceplate, and
 * the list of tabs in the window under them. `openTabId` is the tab open on
 * the right, whose row is lit.
 */
export function Library({ openTabId }: { openTabId?: string }) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState('');
  const [instrument, setInstrument] = useState<Instrument | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [now, setNow] = useState(() => new Date());
  const navigate = useNavigate();
  const filePicker = useRef<HTMLInputElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const uploading = useRef<AbortController | null>(null);
  /** After a delete: the place in the list whose row gets the focus, or -1. */
  const focusRow = useRef(-1);

  useEffect(() => {
    const controller = new AbortController();
    listTabs(controller.signal).then(
      (tabs) => setLoad({ status: 'ready', tabs }),
      () => {
        if (!controller.signal.aborted) {
          setLoad({ status: 'failed' });
        }
      },
    );
    return () => controller.abort();
  }, [attempt]);

  // Leaving the library stops an upload that is under way.
  useEffect(() => () => uploading.current?.abort(), []);

  useEffect(() => {
    const timer = setInterval(() => {
      const today = new Date();
      setNow((current) => (current.toDateString() === today.toDateString() ? current : today));
    }, CHECK_DAY_EVERY_MS);
    return () => clearInterval(timer);
  }, []);

  const tabs = load.status === 'ready' ? load.tabs : [];
  const found = findTabs(tabs, search, instrument);

  /** What is on the screen now, for a request that answers after later renders. */
  const latest = useRef({ openTabId, found });
  useLayoutEffect(() => {
    latest.current = { openTabId, found };
  });

  // After a delete the keyboard moves to the row that took the deleted one's place,
  // unless the person has gone on to another control.
  useLayoutEffect(() => {
    const place = focusRow.current;
    focusRow.current = -1;
    if (place < 0 || document.activeElement !== document.body) {
      return;
    }
    const links = list.current?.querySelectorAll<HTMLElement>('.tab-link') ?? [];
    const next = links[Math.min(place, links.length - 1)] ?? searchField.current;
    next?.focus();
  }, [load]);

  function changeTabs(change: (tabs: Tab[]) => Tab[]) {
    setLoad((current) => (current.status === 'ready' ? { status: 'ready', tabs: change(current.tabs) } : current));
  }

  function retry() {
    setLoad({ status: 'loading' });
    setAttempt((n) => n + 1);
  }

  function showAll() {
    setSearch('');
    setInstrument(null);
  }

  function handleDeleted(deleted: Tab) {
    focusRow.current = latest.current.found.findIndex((tab) => tab.id === deleted.id);
    changeTabs((current) => current.filter((tab) => tab.id !== deleted.id));
    if (deleted.id === latest.current.openTabId) {
      navigate('/');
    }
  }

  async function importFiles(files: File[]) {
    const controller = new AbortController();
    uploading.current = controller;
    const done: Outcome[] = [];
    setOutcomes([]);
    for (const [index, file] of files.entries()) {
      const step = { name: file.name, position: index + 1, count: files.length };
      try {
        if (file.size > MAX_FILE_BYTES) {
          // The API would say the same, after the whole file had been sent.
          throw new ApiError(413, TOO_LARGE);
        }
        setProgress({ ...step, sent: 0 });
        const saved = await importTab(file, {
          signal: controller.signal,
          onProgress: (sent, total) => setProgress({ ...step, sent: total > 0 ? sent / total : 0 }),
        });
        changeTabs((current) => [saved.tab, ...current]);
        // The new tab is at the top; make sure a search or filter is not hiding it.
        showAll();
        done.push({
          name: file.name,
          imported: true,
          text: saved.audioRemoved ? 'Imported. The audio in the file was not saved.' : 'Imported.',
        });
      } catch (error) {
        if (controller.signal.aborted || (error instanceof ApiError && error.status === 401)) {
          return;
        }
        done.push({ name: file.name, imported: false, text: refusal(error) });
      }
      setOutcomes([...done]);
    }
    setProgress(null);
    list.current?.firstElementChild?.scrollIntoView?.({ block: 'nearest' });
  }

  function handleFilesPicked(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    // Emptied so that picking the same file again still counts as a change.
    event.target.value = '';
    if (files.length > 0) {
      void importFiles(files);
    }
  }

  return (
    <div className="library">
      <div className="library-controls">
        <Field ref={searchField} search label="Search tabs" placeholder="Search" value={search} onChange={setSearch} />
        <LitButton
          disabled={load.status !== 'ready' || progress !== null}
          onClick={() => filePicker.current?.click()}
        >
          Import
        </LitButton>
        <input
          ref={filePicker}
          type="file"
          multiple
          hidden
          aria-label="Files to import"
          onChange={handleFilesPicked}
        />
        <div className="instrument-filter" role="group" aria-label="Instrument">
          <LitButton pressed={instrument === null} onClick={() => setInstrument(null)}>
            All
          </LitButton>
          {INSTRUMENTS.map((name) => (
            <LitButton key={name} pressed={instrument === name} onClick={() => setInstrument(name)}>
              {name}
            </LitButton>
          ))}
        </div>
      </div>

      {(progress !== null || outcomes.length > 0) && (
        <GlassDisplay className="import-report">
          {progress !== null && (
            <div className="import-progress" aria-live="polite">
              <p>
                {progress.sent < 1 ? 'Sending' : 'Reading'} <span className="as-typed">{progress.name}</span>
              </p>
              <progress
                aria-label={`Import of ${progress.name}`}
                max={1}
                // Without a value the bar shows work of unknown length: the server is reading the file.
                {...(progress.sent < 1 ? { value: progress.sent } : {})}
              />
              <p className="quiet">
                {progress.sent < 1 ? `${Math.round(progress.sent * 100)}% sent` : 'Waiting for the server'}
                {progress.count > 1 && `, file ${progress.position} of ${progress.count}`}
              </p>
            </div>
          )}
          {outcomes.length > 0 && (
            <ul className="import-outcomes as-typed">
              {outcomes.map((outcome, index) => (
                <li key={index} role={outcome.imported ? undefined : 'alert'}>
                  <span className="quiet">{outcome.name}</span>
                  <span>{outcome.text}</span>
                </li>
              ))}
            </ul>
          )}
          {progress === null && <SoftKey onClick={() => setOutcomes([])}>Close</SoftKey>}
        </GlassDisplay>
      )}

      <GlassDisplay
        className="library-list"
        status={<span aria-live="polite">{load.status === 'ready' && count(found.length, tabs.length)}</span>}
      >
        {load.status === 'loading' && <p className="quiet">Loading your tabs.</p>}
        {load.status === 'failed' && (
          <div className="library-note">
            <p role="alert">Riffbook could not load your tabs.</p>
            <SoftKey onClick={retry}>Try again</SoftKey>
          </div>
        )}
        {load.status === 'ready' && tabs.length === 0 && (
          <div className="library-note">
            <p>No tabs yet.</p>
            <p className="quiet">Import a Guitar Pro, MusicXML or alphaTex file to start.</p>
          </div>
        )}
        {tabs.length > 0 && found.length === 0 && (
          <div className="library-note">
            <p>No tabs match.</p>
            <SoftKey onClick={showAll}>Show all tabs</SoftKey>
          </div>
        )}
        {found.length > 0 && (
          <ul ref={list} className="tab-list" aria-label="Tabs">
            {found.map((tab) => (
              <TabRow
                key={tab.id}
                tab={tab}
                open={tab.id === openTabId}
                now={now}
                onRenamed={(renamed) => changeTabs((current) => current.map((t) => (t.id === renamed.id ? renamed : t)))}
                onDeleted={handleDeleted}
              />
            ))}
          </ul>
        )}
      </GlassDisplay>
    </div>
  );
}
