import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ApiError } from '../app/api.ts';
import { ServerNotice } from '../app/ServerNotice.tsx';
import { Faceplate } from '../look/Faceplate.tsx';
import { GlassDisplay } from '../look/GlassDisplay.tsx';
import { LitButton } from '../look/LitButton.tsx';
import { linkState, shareAddress, shareTab, stopSharing } from './share.ts';
import './share.css';

type Link =
  | { status: 'making' }
  | { status: 'failed'; reason: string }
  | { status: 'ready'; token: string; unsure: boolean }
  | { status: 'stopped' };

/** What the dialog says about the last key pressed: that it worked, or why it did not. */
type Note = { problem: boolean; text: string };

type KeyName = 'copy' | 'stop' | 'again' | 'close';

/** What the API said, or the fallback when it gave no reason. */
function reasonFor(error: unknown, fallback: string) {
  return error instanceof ApiError && error.detail ? error.detail : fallback;
}

/**
 * The Share dialog for one tab. Opening it makes the tab's link, or fetches
 * the one it already has: the API keeps one link for a tab until sharing is
 * stopped. It closes with the Close key or Escape, and `onClose` runs then.
 */
function ShareDialog({ tabId, onClose }: { tabId: string; onClose: () => void }) {
  const [link, setLink] = useState<Link>({ status: 'making' });
  const [attempt, setAttempt] = useState(0);
  const [stopping, setStopping] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const address = useRef<HTMLSpanElement>(null);
  const copyKey = useRef<HTMLButtonElement>(null);
  const stopKey = useRef<HTMLButtonElement>(null);
  const againKey = useRef<HTMLButtonElement>(null);
  const closeKey = useRef<HTMLButtonElement>(null);
  /** The key the keyboard goes to next, once it is on the screen and can be pressed. */
  const focusNext = useRef<KeyName | null>(null);
  /** Counts the copies and the presses of Stop sharing, so a copy that ends late knows it is no longer the news. */
  const latest = useRef(0);

  // A modal dialog: the screen behind it cannot be reached until it closes.
  useLayoutEffect(() => {
    if (dialog.current && !dialog.current.open) {
      dialog.current.showModal();
    }
  }, []);

  // Keys come and go as the dialog changes, and a key that is gone or disabled
  // drops the focus. This puts it on the key that follows from what happened.
  useLayoutEffect(() => {
    const key = { copy: copyKey, stop: stopKey, again: againKey, close: closeKey, none: null }[
      focusNext.current ?? 'none'
    ]?.current;
    if (key && !key.disabled) {
      focusNext.current = null;
      key.focus();
    }
  });

  useEffect(() => {
    const controller = new AbortController();
    shareTab(tabId, controller.signal).then(
      (token) => {
        if (!controller.signal.aborted) {
          focusNext.current = 'copy';
          setLink({ status: 'ready', token, unsure: false });
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          focusNext.current = 'again';
          setLink({ status: 'failed', reason: reasonFor(error, 'Riffbook could not make the link. Try again.') });
        }
      },
    );
    return () => controller.abort();
  }, [tabId, attempt]);

  // The playing screen behind the dialog takes Space as Play or Pause, and it
  // leaves alone a press that something else has already used. So Space is
  // marked as used here first, except on a key, where it presses that key.
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (event.key === ' ' && !(event.target instanceof Element && event.target.closest('button'))) {
        event.preventDefault();
      }
    };
    window.addEventListener('keydown', listener, true);
    return () => window.removeEventListener('keydown', listener, true);
  }, []);

  function makeAgain() {
    focusNext.current = 'close';
    setLink({ status: 'making' });
    setAttempt(attempt + 1);
  }

  async function copy(text: string) {
    latest.current += 1;
    const mine = latest.current;
    // A browser can take a while over a copy. If Copy link or Stop sharing was pressed since, what the dialog says belongs to that press.
    const overtaken = () => latest.current !== mine;
    try {
      await navigator.clipboard.writeText(text);
      if (overtaken()) {
        return;
      }
      setNote({ problem: false, text: 'Link copied.' });
    } catch {
      if (overtaken()) {
        return;
      }
      // The browser has no clipboard for this page, or refused. The link is selected instead, ready to copy by hand.
      if (address.current) {
        getSelection()?.selectAllChildren(address.current);
      }
      setNote({ problem: true, text: 'Riffbook could not copy the link. It is selected, so you can copy it yourself.' });
    }
  }

  async function stop(token: string) {
    latest.current += 1;
    setStopping(true);
    setNote(null);
    try {
      await stopSharing(tabId);
    } catch (error) {
      // An error status does not say what became of the link. A 404, for one, is the answer for a tab that is gone, which
      // took its link with it, and for a tab of another account, whose link is left alone. So the link is asked for.
      const state = error instanceof ApiError ? await linkState(token) : 'unknown';
      if (state !== 'ended') {
        const unsure = state === 'unknown';
        focusNext.current = 'stop';
        setLink({ status: 'ready', token, unsure });
        setNote({
          problem: true,
          text: `Riffbook could not stop sharing. The link ${unsure ? 'may still work' : 'still works'}. Try again.`,
        });
        setStopping(false);
        return;
      }
    }
    focusNext.current = 'close';
    setLink({ status: 'stopped' });
    setStopping(false);
  }

  return (
    <dialog
      ref={dialog}
      className="share-dialog"
      aria-labelledby={`${id}-name`}
      aria-describedby={`${id}-about`}
      closedby={stopping ? 'none' : undefined}
      onClose={onClose}
      onCancel={(event) => {
        // Escape waits for Stop sharing to finish, so its outcome is not missed.
        if (stopping) {
          event.preventDefault();
        }
      }}
    >
      <Faceplate className="share-plate">
        <h2 id={`${id}-name`} className="share-name">
          Share link
        </h2>
        <GlassDisplay>
          <div className="share-words" aria-busy={link.status === 'making'}>
            <p id={`${id}-about`}>
              Anyone with this link can view and play this one tab. They cannot see the rest of your library.
            </p>
            {link.status === 'making' && (
              <p className="quiet" role="status">
                Making the link.
              </p>
            )}
            {link.status === 'failed' && <p role="alert">{link.reason}</p>}
            {link.status === 'ready' && (
              <p className="share-link">
                <span className="quiet">Link</span>
                <span ref={address} className="share-address as-typed">
                  {shareAddress(link.token)}
                </span>
              </p>
            )}
            {link.status === 'stopped' && <p role="status">Sharing has stopped. The link no longer works.</p>}
            {note && <p role={note.problem ? 'alert' : 'status'}>{note.text}</p>}
          </div>
        </GlassDisplay>
        {(link.status === 'making' || stopping) && <ServerNotice />}
        <div className="share-keys">
          {link.status === 'ready' && !link.unsure && (
            <LitButton ref={copyKey} disabled={stopping} onClick={() => void copy(shareAddress(link.token))}>
              Copy link
            </LitButton>
          )}
          {link.status === 'ready' && (
            <LitButton ref={stopKey} disabled={stopping} onClick={() => void stop(link.token)}>
              {stopping ? 'Stopping' : 'Stop sharing'}
            </LitButton>
          )}
          {link.status === 'failed' && (
            <LitButton ref={againKey} onClick={makeAgain}>
              Try again
            </LitButton>
          )}
          <LitButton ref={closeKey} disabled={stopping} onClick={() => dialog.current?.close()}>
            Close
          </LitButton>
        </div>
      </Faceplate>
    </dialog>
  );
}

/**
 * The Share link key in the open tab's header, with the dialog it opens. The
 * tab is shared from the moment the dialog first opens until Stop sharing.
 */
export function ShareLink({ tabId }: { tabId: string }) {
  const [open, setOpen] = useState(false);
  const shareKey = useRef<HTMLButtonElement>(null);

  function close() {
    setOpen(false);
    // Browsers put the focus back where it was before the dialog. Safari does not
    // focus a key that is clicked, so there it would be nowhere.
    shareKey.current?.focus();
  }

  return (
    <div className="tab-actions">
      <LitButton ref={shareKey} onClick={() => setOpen(true)}>
        Share link
      </LitButton>
      {open && <ShareDialog tabId={tabId} onClose={close} />}
    </div>
  );
}
