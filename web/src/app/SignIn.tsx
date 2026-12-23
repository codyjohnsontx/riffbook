import { useSearchParams } from 'react-router';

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
      <h1 className="brand">Riffbook</h1>
      {refused && <p role="alert">Riffbook is not open for sign-up yet.</p>}
      <a className="button primary" href="/api/auth/login">
        Sign in with Google
      </a>
    </main>
  );
}
