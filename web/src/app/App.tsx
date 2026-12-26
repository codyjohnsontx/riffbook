import { Route, Routes } from 'react-router';
import { Faceplate } from '../look/Faceplate.tsx';
import { GlassDisplay } from '../look/GlassDisplay.tsx';
import { LitButton } from '../look/LitButton.tsx';
import { LessonList, LessonScreen } from '../lessons/LessonScreen.tsx';
import { SessionGate } from './SessionGate.tsx';
import { SessionProvider } from './session.tsx';
import { TabScreen } from '../player/TabScreen.tsx';
import { NoTabOpen, Shell } from './Shell.tsx';
import { SignIn } from './SignIn.tsx';

function NotFound() {
  return (
    <main className="centered">
      <Faceplate className="narrow">
        <h1 className="brand">Riffbook</h1>
        <GlassDisplay>
          <p>This page does not exist.</p>
        </GlassDisplay>
        <LitButton to="/">Go to the library</LitButton>
      </Faceplate>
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
          <Route path="lessons" element={<LessonList />} />
          <Route path="lessons/:lessonId" element={<LessonScreen />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
    </SessionProvider>
  );
}
