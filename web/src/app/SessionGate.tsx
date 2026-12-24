import type { ReactNode } from 'react';
import { Navigate } from 'react-router';
import { Faceplate } from '../look/Faceplate.tsx';
import { GlassDisplay } from '../look/GlassDisplay.tsx';
import { LitButton } from '../look/LitButton.tsx';
import { ServerNotice } from './ServerNotice.tsx';
import { useSession } from './session.tsx';

/**
 * Shows its children once the session is known and matches `needs`. Until
 * then it shows the wait screen, and it redirects when the session is the
 * other kind: signed-out visitors to the sign-in screen, signed-in users home.
 */
export function SessionGate({ needs, children }: { needs: 'signedIn' | 'signedOut'; children: ReactNode }) {
  const { state, retry } = useSession();

  if (state.status === 'loading') {
    return (
      <main className="centered" aria-busy="true">
        <Faceplate className="narrow">
          <h1 className="brand">Riffbook</h1>
          <ServerNotice />
        </Faceplate>
      </main>
    );
  }
  if (state.status === 'failed') {
    return (
      <main className="centered">
        <Faceplate className="narrow">
          <h1 className="brand">Riffbook</h1>
          <GlassDisplay>
            <p role="alert">Riffbook could not load your account.</p>
          </GlassDisplay>
          <LitButton onClick={retry}>Try again</LitButton>
        </Faceplate>
      </main>
    );
  }
  if (state.status !== needs) {
    return <Navigate to={needs === 'signedIn' ? '/sign-in' : '/'} replace />;
  }
  return children;
}
