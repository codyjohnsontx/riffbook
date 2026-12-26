import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../app/api.ts';
import { Field } from '../look/Field.tsx';
import { SoftKey } from '../look/SoftKey.tsx';
import { deleteTab, formatName, lastPlayed, renameTab } from './tabs.ts';
import type { Tab } from './tabs.ts';

/** The API's limit for a title. */
const MAX_TITLE_LENGTH = 200;

type TabRowProps = {
  tab: Tab;
  /** This tab is the one open on the right. */
  open: boolean;
  now: Date;
  /** A request for this tab has started: keep the row listed so its outcome can be seen. */
  onHold: () => void;
  /** The row is back to normal, so search and the filter may hide it again. */
  onRelease: () => void;
  onRenamed: (tab: Tab) => void;
  onDeleted: (tab: Tab) => void;
};

/** What the API said, or the fallback when it gave no reason. */
function reasonFor(error: unknown, fallback: string) {
  return error instanceof ApiError && error.detail ? error.detail : fallback;
}

/**
 * One tab in the library list: its title as a link that opens it with the
 * artist beside it, the facts about it, and a key that turns the row into a
 * rename form. Delete is in that form and asks before it deletes.
 */
export function TabRow({ tab, open, now, onHold, onRelease, onRenamed, onDeleted }: TabRowProps) {
  const [mode, setMode] = useState<'row' | 'rename' | 'confirm'>('row');
  const [title, setTitle] = useState(tab.title);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  const editKey = useRef<HTMLButtonElement>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const keepKey = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);

  // Focus follows the row as it changes, so the keyboard is never left on a control that is
  // gone or was disabled during a request. Focus the person has put elsewhere stays there.
  // A layout effect, so the focus has moved before the changed row is painted.
  useLayoutEffect(() => {
    if (!moved.current || busy || document.activeElement !== document.body) {
      return;
    }
    if (mode === 'rename') {
      titleField.current?.focus();
      titleField.current?.select();
    } else if (mode === 'confirm') {
      keepKey.current?.focus();
    } else {
      editKey.current?.focus();
    }
  }, [mode, busy]);

  function show(next: typeof mode) {
    moved.current = true;
    setProblem(null);
    setMode(next);
    if (next === 'row') {
      onRelease();
    }
  }

  function startRename() {
    setTitle(tab.title);
    show('rename');
  }

  async function rename(event: FormEvent) {
    event.preventDefault();
    const wanted = title.trim();
    if (wanted === '') {
      setProblem('The title cannot be empty.');
      return;
    }
    if (wanted === tab.title) {
      show('row');
      return;
    }
    setBusy(true);
    onHold();
    setProblem(null);
    try {
      onRenamed(await renameTab(tab.id, wanted));
      show('row');
    } catch (error) {
      setProblem(reasonFor(error, 'Riffbook could not rename the tab. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    onHold();
    setProblem(null);
    try {
      await deleteTab(tab.id);
    } catch (error) {
      // A tab that is already gone is as deleted as it can be.
      if (!(error instanceof ApiError && error.status === 404)) {
        setProblem(reasonFor(error, 'Riffbook could not delete the tab. Try again.'));
        setBusy(false);
        return;
      }
    }
    onDeleted(tab);
  }

  function closeOnEscape(event: KeyboardEvent) {
    if (event.key === 'Escape' && !busy) {
      show('row');
    }
  }

  if (mode === 'rename') {
    return (
      <li className="tab-row">
        <form className="tab-form" onSubmit={rename} onKeyDown={closeOnEscape}>
          <label htmlFor={`${id}-title`}>Title</label>
          <Field
            ref={titleField}
            id={`${id}-title`}
            value={title}
            onChange={setTitle}
            maxLength={MAX_TITLE_LENGTH}
            disabled={busy}
          />
          {problem && <p role="alert">{problem}</p>}
          <div className="tab-keys">
            <SoftKey disabled={busy}>{busy ? 'Saving' : 'Save'}</SoftKey>
            <SoftKey disabled={busy} onClick={() => show('row')}>
              Cancel
            </SoftKey>
            <SoftKey disabled={busy} onClick={() => show('confirm')}>
              Delete
            </SoftKey>
          </div>
        </form>
      </li>
    );
  }

  if (mode === 'confirm') {
    return (
      <li className="tab-row">
        <div
          className="tab-form"
          role="alertdialog"
          aria-labelledby={`${id}-ask`}
          aria-describedby={`${id}-warn`}
          onKeyDown={closeOnEscape}
        >
          <p id={`${id}-ask`}>
            Delete <span className="as-typed">“{tab.title}”</span>?
          </p>
          <p id={`${id}-warn`}>This cannot be undone.</p>
          {problem && <p role="alert">{problem}</p>}
          <div className="tab-keys">
            <SoftKey disabled={busy} onClick={remove}>
              {busy ? 'Deleting' : 'Delete'}
            </SoftKey>
            <SoftKey ref={keepKey} disabled={busy} onClick={() => show('row')}>
              Keep
            </SoftKey>
          </div>
        </div>
      </li>
    );
  }

  return (
    <li className={open ? 'tab-row is-open' : 'tab-row'}>
      {/* The line is cut to fit; pointing at the row shows it whole. */}
      <p className="tab-name as-typed" title={tab.artist ? `${tab.title} · ${tab.artist}` : tab.title}>
        <Link className="tab-link" to={`/tabs/${tab.id}`} aria-current={open ? 'page' : undefined}>
          {tab.title}
        </Link>
        {tab.artist && <span className="tab-artist quiet">{tab.artist}</span>}
      </p>
      <p className="tab-facts quiet as-typed">
        <span>{[tab.instruments, tab.tunings].filter(Boolean).join(' · ')}</span>
        <span>
          {tab.isDraft && <span className="tab-draft">Draft · </span>}
          {formatName(tab.sourceFormat)} · {lastPlayed(tab.lastPlayedAtUtc, now)}
        </span>
      </p>
      <SoftKey ref={editKey} label={`Rename or delete ${tab.title}`} onClick={startRename}>
        <span className="more-dots" aria-hidden="true" />
      </SoftKey>
    </li>
  );
}
