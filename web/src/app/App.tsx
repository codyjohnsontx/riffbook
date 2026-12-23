import { Link, Route, Routes } from 'react-router';
import { SessionGate } from './SessionGate.tsx';
import { SessionProvider } from './session.tsx';
import { NoTabOpen, Shell, TabScreen } from './Shell.tsx';
import { SignIn } from './SignIn.tsx';

function NotFound() {
  return (
    <main className="centered">
      <h1 className="brand">Riffbook</h1>
      <p>This page does not exist.</p>
      <Link className="button" to="/">
        Go to the library
      </Link>
    </main>
  );
}

/** The routes. A router (BrowserRouter in the app, MemoryRouter in tests) goes around it. */
export function App() {
  return (
    <SessionProvider>
      <Routes>
        <Route
          path="/sign-in"
          element={
            <SessionGate needs="signedOut">
              <SignIn />
            </SessionGate>
          }
        />
        <Route
          element={
            <SessionGate needs="signedIn">
              <Shell />
            </SessionGate>
          }
        >
          <Route index element={<NoTabOpen />} />
          <Route path="tabs/:tabId" element={<TabScreen />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
    </SessionProvider>
  );
}
