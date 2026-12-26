import { useEffect, useState } from 'react';
import { useOutletContext, useParams } from 'react-router';
import { api, ApiError, apiFile } from '../app/api.ts';
import type { TabFile } from '../app/api.ts';
import { GlassDisplay } from '../look/GlassDisplay.tsx';
import { LitButton } from '../look/LitButton.tsx';
import { ShareLink } from '../share/ShareLink.tsx';

/** What GET /api/tabs/{id} answers, as far as this screen uses it. */
type Tab = { title: string; artist?: string | null; instruments?: string | null; tunings?: string | null };

type State =
  | { status: 'loading' }
  | { status: 'ready'; tab: Tab; file: TabFile; view: typeof import('./TabView.tsx') }
  | { status: 'missing' }
  | { status: 'failed' }
  /** The playing screen's own files did not load. After a new release only a fresh page knows their addresses. */
  | { status: 'noScreen' };

function isTab(value: unknown): value is Tab {
  return typeof value === 'object' && value !== null && typeof (value as { title?: unknown }).title === 'string';
}

function text(value: unknown) {
  return typeof value === 'string' ? value : null;
}

/** What the frame around the open tab shares with it. */
export type TabScreenContext = {
  /** The open tab as the library last renamed it, or null. */
  renamed: Tab | null;
  /** Tells the library that a tab was played just now, so its row says so. */
  onPlayed: (tabId: string) => void;
};

function OpenTab({ tabId }: { tabId: string }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const { renamed, onPlayed } = useOutletContext<TabScreenContext>();
  const [renamedBefore] = useState(renamed);

  // Saved once for each time the tab is opened, when it is first heard. A failure
  // is not shown: nothing the person is doing depends on it.
  function savePlayed() {
    api(`/api/tabs/${encodeURIComponent(tabId)}/last-played`, { method: 'POST' }).then(
      () => onPlayed(tabId),
      () => {},
    );
  }

  useEffect(() => {
    const controller = new AbortController();
    const path = `/api/tabs/${encodeURIComponent(tabId)}`;
    Promise.all([
      api(path, { signal: controller.signal }),
      apiFile(`${path}/content`, { signal: controller.signal }),
      // The playing screen, with alphaTab, is fetched here: only once a tab is opened.
      import('./TabView.tsx').catch(() => null),
    ]).then(
      ([tab, file, view]) => {
        if (controller.signal.aborted) {
          return;
        }
        if (view === null) {
          setState({ status: 'noScreen' });
        } else {
          setState(isTab(tab) ? { status: 'ready', tab, file, view } : { status: 'failed' });
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ status: error instanceof ApiError && error.status === 404 ? 'missing' : 'failed' });
          // The other request may still be waiting for the server; its answer is of no use now.
          controller.abort();
        }
      },
    );
    return () => controller.abort();
  }, [tabId, attempt]);

  if (state.status === 'ready') {
    const { file, view } = state;
    const tab = renamed !== null && renamed !== renamedBefore ? renamed : state.tab;
    return (
      <main className="tab-view">
        <view.TabView
          title={tab.title}
          artist={text(tab.artist)}
          instruments={text(tab.instruments)}
          tunings={text(tab.tunings)}
          file={file}
          onPlayed={savePlayed}
          actions={<ShareLink tabId={tabId} />}
        />
      </main>
    );
  }
  if (state.status === 'loading') {
    return (
      <main className="tab-view" aria-busy="true">
        <GlassDisplay>
          <p className="quiet">Opening the tab.</p>
        </GlassDisplay>
      </main>
    );
  }
  if (state.status === 'missing') {
    return (
      <main className="tab-view">
        <GlassDisplay>
          <p role="alert">This tab does not exist. It may have been deleted.</p>
        </GlassDisplay>
      </main>
    );
  }
  return (
    <main className="tab-view">
      <GlassDisplay>
        <p role="alert">Riffbook could not load this tab.</p>
      </GlassDisplay>
      <div className="player-keys">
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
      </div>
    </main>
  );
}

/** The right column for an open tab. Opening another tab starts it afresh. */
export function TabScreen() {
  const { tabId = '' } = useParams();
  return <OpenTab key={tabId} tabId={tabId} />;
}
