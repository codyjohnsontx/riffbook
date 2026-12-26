import { useState } from 'react';
import { Link, Outlet, useMatch } from 'react-router';
import { Faceplate } from '../look/Faceplate.tsx';
import { Library } from '../library/Library.tsx';
import { GlassDisplay } from '../look/GlassDisplay.tsx';
import { LitButton } from '../look/LitButton.tsx';
import { ServerNotice } from './ServerNotice.tsx';
import { useSession } from './session.tsx';

/**
 * The layout A frame: the library sidebar on the left and the open tab on the
 * right. On a phone they are two screens: the library, and the open tab with a
 * key that goes back to the library.
 */
export function Shell() {
  const { state, signOut } = useSession();
  const openTabId = useMatch('/tabs/:tabId')?.params.tabId;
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
      <div className={openTabId === undefined ? 'columns' : 'columns tab-open'}>
        <aside className="sidebar" aria-label="Library">
          <h1 className="brand">
            <Link to="/">Riffbook</Link>
          </h1>
          <Library openTabId={openTabId} />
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
          <Outlet />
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

/** The right column for an open tab: header, the tab itself, and the transport bar. */
export function TabScreen() {
  return (
    <>
      <main className="tab-view">
        <GlassDisplay status={<span className="quiet">The title and buttons will appear here.</span>}>
          <p className="quiet">The tab will be drawn here.</p>
        </GlassDisplay>
      </main>
      <footer className="transport" aria-label="Transport">
        <p>Playback controls will appear here.</p>
      </footer>
    </>
  );
}
