import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useParams } from 'react-router';
import { ApiError } from '../app/api.ts';
import { ServerNotice } from '../app/ServerNotice.tsx';
import { Faceplate } from '../look/Faceplate.tsx';
import { GlassDisplay } from '../look/GlassDisplay.tsx';
import { LitButton } from '../look/LitButton.tsx';
import { loadSharedTab } from './share.ts';
import type { SharedTab } from './share.ts';
import './share.css';

type State =
  | { status: 'loading' }
  | { status: 'ready'; tab: SharedTab; view: typeof import('../player/TabView.tsx') }
  /** The link is unknown, or its owner stopped sharing. The API answers both the same way. */
  | { status: 'gone' }
  | { status: 'failed' }
  /** The playing screen's own files did not load. After a new release only a fresh page knows their addresses. */
  | { status: 'noScreen' };

/** One small plate in the middle, for everything this page says before a tab is on it. */
function Plate({ busy, children }: { busy?: boolean; children: ReactNode }) {
  return (
    <main className="centered" aria-busy={busy}>
      <Faceplate className="narrow">
        <h1 className="brand">Riffbook</h1>
        {children}
      </Faceplate>
    </main>
  );
}

function OpenSharedTab({ token }: { token: string }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      loadSharedTab(token, controller.signal),
      // The playing screen, with alphaTab, is fetched here, as it is when a tab of the library opens.
      import('../player/TabView.tsx').catch(() => null),
    ]).then(
      ([tab, view]) => {
        if (!controller.signal.aborted) {
          setState(view === null ? { status: 'noScreen' } : { status: 'ready', tab, view });
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ status: error instanceof ApiError && error.status === 404 ? 'gone' : 'failed' });
        }
      },
    );
    return () => controller.abort();
  }, [token, attempt]);

  if (state.status === 'ready') {
    const { tab, view } = state;
    return (
      <Faceplate className="frame">
        <header className="shared-top">
          <h1 className="brand">Riffbook</h1>
          <LitButton to="/sign-in">Sign in</LitButton>
        </header>
        <div className="shared-stage">
          <main className="tab-view">
            <view.TabView title={tab.title} file={tab.file} />
          </main>
        </div>
      </Faceplate>
    );
  }
  if (state.status === 'loading') {
    return (
      <Plate busy>
        <GlassDisplay>
          <p className="quiet">Opening the shared tab.</p>
        </GlassDisplay>
        <ServerNotice />
      </Plate>
    );
  }
  if (state.status === 'gone') {
    return (
      <Plate>
        <GlassDisplay>
          <p role="alert">This link no longer works.</p>
        </GlassDisplay>
        <LitButton to="/sign-in">Sign in</LitButton>
      </Plate>
    );
  }
  return (
    <Plate>
      <GlassDisplay>
        <p role="alert">Riffbook could not load this tab.</p>
      </GlassDisplay>
      <div className="shared-keys">
        <LitButton
          onClick={() => {
            if (state.status === 'noScreen') {
              location.reload();
              return;
            }
            setState({ status: 'loading' });
            setAttempt(attempt + 1);
          }}
        >
          Try again
        </LitButton>
        <LitButton to="/sign-in">Sign in</LitButton>
      </div>
    </Plate>
  );
}

/**
 * The page a share link opens, at /s/{token}: one tab, read only, with the
 * keys that play it and a link to sign in. It is for anyone, so it sits
 * outside the session and asks the API for nothing but the shared tab.
 */
export function SharedTabPage() {
  const { token = '' } = useParams();
  return <OpenSharedTab key={token} token={token} />;
}
