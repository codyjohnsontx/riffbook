import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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

/** The file being imported now, and its place among the picked files. */
type Progress = { name: string; position: number; count: number };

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
 * the right, whose row is lit; `onOpenTabRenamed` runs when that tab gets
 * another title here. `played` says when tabs were played since the list was
 * loaded, by id, so their rows say so without loading the list again.
 */
export function Library({
  openTabId,
  onOpenTabRenamed,
  played = {},
}: {
  openTabId?: string;
  onOpenTabRenamed: (tab: Tab) => void;
  played?: Record<string, string>;
}) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState('');
  const [instrument, setInstrument] = useState<Instrument | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  /** The rows with a request under way or failed. Search and the filter do not hide them. */
  const [held, setHeld] = useState<string[]>([]);
  const [now, setNow] = useState(() => new Date());
  const navigate = useNavigate();
  const filePicker = useRef<HTMLInputElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const uploading = useRef<AbortController | null>(null);
  /** After a control or its row is gone: the place in the list whose row gets the focus, or -1. */
  const focusRow = useRef(-1);
  const deletedIds = useRef(new Set<string>());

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

  useEffect(() => {
    if (openTabId !== undefined && deletedIds.current.has(openTabId)) {
      navigate('/', { replace: true });
    }
  }, [openTabId, navigate]);

  const tabs = useMemo(
    () =>
      (load.status === 'ready' ? load.tabs : []).map((tab) =>
        played[tab.id] ? { ...tab, lastPlayedAtUtc: played[tab.id] } : tab,
      ),
    [load, played],
  );
  const matches = findTabs(tabs, search, instrument);
  const found = held.length === 0 ? matches : tabs.filter((tab) => matches.includes(tab) || held.includes(tab.id));

  /** What is on the screen now, for a request that answers after later renders. */
  const latest = useRef({ openTabId, found });
  useLayoutEffect(() => {
    latest.current = { openTabId, found };
  });

  // When the control with the focus is gone, the keyboard moves to the row in its place,
  // unless the person has gone on to another control.
  useLayoutEffect(() => {
    if (load.status === 'loading') {
      return;
    }
    const place = focusRow.current;
    focusRow.current = -1;
    if (place < 0 || document.activeElement !== document.body) {
      return;
    }
    const rows = list.current?.querySelectorAll('.tab-row') ?? [];
    const row = rows[Math.min(place, rows.length - 1)];
    // The title link, the title field of a row being renamed, or Keep on a row that is asking.
    const next = row?.querySelector<HTMLElement>('.tab-link, .field, .soft-key:last-child') ?? searchField.current;
    next?.focus();
  });

  function changeTabs(change: (tabs: Tab[]) => Tab[]) {
    setLoad((current) => (current.status === 'ready' ? { status: 'ready', tabs: change(current.tabs) } : current));
  }

  function release(id: string) {
    focusRow.current = latest.current.found.findIndex((tab) => tab.id === id);
    setHeld((current) => current.filter((other) => other !== id));
  }

  function retry() {
    focusRow.current = 0;
    setLoad({ status: 'loading' });
    setAttempt((n) => n + 1);
  }

  function showAll() {
    focusRow.current = 0;
    setSearch('');
    setInstrument(null);
  }

  function closeReport() {
    focusRow.current = 0;
    setOutcomes([]);
  }

  function handleRenamed(renamed: Tab) {
    changeTabs((current) => current.map((tab) => (tab.id === renamed.id ? renamed : tab)));
    if (renamed.id === latest.current.openTabId) {
      onOpenTabRenamed(renamed);
    }
  }

  function handleDeleted(deleted: Tab) {
    deletedIds.current.add(deleted.id);
    release(deleted.id);
    changeTabs((current) => current.filter((tab) => tab.id !== deleted.id));
    if (deleted.id === latest.current.openTabId) {
      // Replaced, so that Back does not open a tab that is gone.
      navigate('/', { replace: true });
    }
  }

  async function importFiles(files: File[]) {
    const controller = new AbortController();
    uploading.current = controller;
    const done: Outcome[] = [];
    setOutcomes([]);
    for (const [index, file] of files.entries()) {
      try {
        if (file.size > MAX_FILE_BYTES) {
          // The API would say the same, after the whole file had been sent.
          throw new ApiError(413, TOO_LARGE);
        }
        setProgress({ name: file.name, position: index + 1, count: files.length });
        const saved = await importTab(file, controller.signal);
        changeTabs((current) => [saved.tab, ...current]);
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
            <p className="import-progress" aria-live="polite">
              Importing <span className="as-typed">{progress.name}</span>
              {progress.count > 1 && `, ${progress.position} of ${progress.count}`}
            </p>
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
          {progress === null && <SoftKey onClick={closeReport}>Close</SoftKey>}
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
                onHold={() => setHeld((current) => [...current, tab.id])}
                onRelease={() => release(tab.id)}
                onRenamed={handleRenamed}
                onDeleted={handleDeleted}
              />
            ))}
          </ul>
        )}
      </GlassDisplay>
    </div>
  );
}
