import { useState } from 'react';
import { Link, Outlet, useMatch } from 'react-router';
import { Faceplate } from '../look/Faceplate.tsx';
import { Library } from '../library/Library.tsx';
import type { Tab } from '../library/tabs.ts';
import { GlassDisplay } from '../look/GlassDisplay.tsx';
import type { TabScreenContext } from '../player/TabScreen.tsx';
import { LitButton } from '../look/LitButton.tsx';
import { ServerNotice } from './ServerNotice.tsx';
import { useSession } from './session.tsx';

/**
 * The layout A frame: the library sidebar on the left and the open tab or the
 * lessons on the right. On a phone they are two screens: the library, and the
 * open tab or the lessons with a key that goes back to the library.
 */
export function Shell() {
  const { state, signOut } = useSession();
  const openTabId = useMatch('/tabs/:tabId')?.params.tabId;
  const onLessons = useMatch('/lessons/*') !== null;
  const [renamed, setRenamed] = useState<Tab | null>(null);
  /** When each tab played in this visit was played, by its id. */
  const [played, setPlayed] = useState<Record<string, string>>({});
  const [signOutFailed, setSignOutFailed] = useState(false);

  async function handleSignOut() {
    setSignOutFailed(false);
    try {
      await signOut();
    } catch {
      setSignOutFailed(true);
    }
  }

  return (
    <Faceplate className="frame">
      <ServerNotice />
      <div className={openTabId === undefined && !onLessons ? 'columns' : 'columns tab-open'}>
        <aside className="sidebar" aria-label="Library">
          <div className="sidebar-top">
            <h1 className="brand">
              <Link to="/">Riffbook</Link>
            </h1>
            <LitButton to="/lessons" current={onLessons}>
              Lessons
            </LitButton>
          </div>
          <Library openTabId={openTabId} onOpenTabRenamed={setRenamed} played={played} />
          <div className="account">
            {state.status === 'signedIn' && <span className="account-email as-typed">{state.email}</span>}
            <LitButton onClick={handleSignOut}>Sign out</LitButton>
            {signOutFailed && <p role="alert">Could not sign out. Try again.</p>}
          </div>
        </aside>
        <div className="stage">
          <nav className="to-library" aria-label="Back">
            <LitButton to="/">Library</LitButton>
          </nav>
          <Outlet
            context={
              {
                renamed,
                onPlayed: (tabId) => setPlayed((before) => ({ ...before, [tabId]: new Date().toISOString() })),
              } satisfies TabScreenContext
            }
          />
        </div>
      </div>
    </Faceplate>
  );
}

/** The right column when no tab is open. */
export function NoTabOpen() {
  return (
    <main className="tab-view">
      <GlassDisplay>
        <p className="quiet">No tab open.</p>
      </GlassDisplay>
    </main>
  );
}
