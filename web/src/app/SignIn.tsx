import { useSearchParams } from 'react-router';
import { Faceplate } from '../look/Faceplate.tsx';
import { GlassDisplay } from '../look/GlassDisplay.tsx';
import { LitButton } from '../look/LitButton.tsx';

/**
 * The sign-in screen. Sign-in is a full page load of the API's Google
 * challenge, so the button is a plain link and not a client-side route.
 * Sign-in on the API (PR 3) must meet this contract: it redirects a refused
 * account to /sign-in?error=not-allowed.
 */
export function SignIn() {
  const [params] = useSearchParams();
  const refused = params.get('error') === 'not-allowed';

  return (
    <main className="centered">
      <Faceplate className="narrow">
        <h1 className="brand">Riffbook</h1>
        {refused && (
          <GlassDisplay>
            <p role="alert">Riffbook is not open for sign-up yet.</p>
          </GlassDisplay>
        )}
        <LitButton href="/api/auth/login">Sign in with Google</LitButton>
      </Faceplate>
    </main>
  );
}
