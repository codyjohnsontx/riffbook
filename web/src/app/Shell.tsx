import { useState } from 'react';
import { Link, Outlet, useParams } from 'react-router';
import { ServerNotice } from './ServerNotice.tsx';
import { useSession } from './session.tsx';

/**
 * The layout A frame: the library sidebar on the left and the open tab on the
 * right. On a phone the two are separate screens, chosen by the route.
 */
export function Shell() {
  const { state, signOut } = useSession();
  const { tabId } = useParams();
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
    <div className={tabId ? 'frame tab-open' : 'frame'}>
      <ServerNotice />
      <div className="columns">
        <aside className="sidebar" aria-label="Library">
          <h1 className="brand">
            <Link to="/">Riffbook</Link>
          </h1>
          <div className="sidebar-body">
            <p className="placeholder">Your tabs will be listed here.</p>
          </div>
          <div className="account">
            {state.status === 'signedIn' && <span className="account-email">{state.email}</span>}
            <button type="button" onClick={handleSignOut}>
              Sign out
            </button>
            {signOutFailed && <p role="alert">Could not sign out. Try again.</p>}
          </div>
        </aside>
        <div className="stage">
          <Outlet />
        </div>
      </div>
    </div>
  );
}

/** The right column when no tab is open. */
export function NoTabOpen() {
  return (
    <main className="tab-view">
      <p className="placeholder">No tab open.</p>
    </main>
  );
}

/** The right column for an open tab: header, the tab itself, and the transport bar. */
export function TabScreen() {
  return (
    <>
      <main className="tab-view">
        <header className="tab-head">
          <Link className="button back" to="/">
            Library
          </Link>
        </header>
        <p className="placeholder">The tab will be drawn here.</p>
      </main>
      <footer className="transport" aria-label="Transport">
        <p className="placeholder">Playback controls will appear here.</p>
      </footer>
    </>
  );
}
