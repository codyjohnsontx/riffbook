import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { GIVE_UP_AFTER_MS, RETRY_EVERY_MS, SLOW_AFTER_MS } from './api.ts';
import { App } from './App.tsx';
import appStyles from './App.css?raw';

// The API is mocked at fetch. Each test says how it answers, by path.
type Answer = () => Response | Promise<Response>;
let answers: Record<string, Answer>;
const fetchMock = vi.fn<typeof fetch>(async (input) => answers[String(input)]());

const signedIn: Answer = () =>
  new Response(JSON.stringify({ email: 'player@example.com' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
const status = (code: number): Answer => () => new Response(null, { status: code });
const emptyLibrary: Answer = () =>
  new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  // The signed-in frame loads the library; Library.test.tsx covers what it shows.
  answers = { '/api/tabs': emptyLibrary };
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fetchMock.mockClear();
});

test('a signed-out visitor is sent to the sign-in screen', async () => {
  answers['/api/me'] = status(401);
  renderAt('/');

  const link = await screen.findByRole('link', { name: 'Sign in with Google' });
  expect(link.getAttribute('href')).toBe('/api/auth/login');
  expect(screen.queryByRole('complementary', { name: 'Library' })).toBeNull();
  expect(screen.queryByText('Riffbook is not open for sign-up yet.')).toBeNull();
});

test('the sign-in screen tells a refused account that sign-up is closed', async () => {
  answers['/api/me'] = status(401);
  renderAt('/sign-in?error=not-allowed');

  expect((await screen.findByRole('alert')).textContent).toBe('Riffbook is not open for sign-up yet.');
  expect(screen.getByRole('link', { name: 'Sign in with Google' })).toBeDefined();
});

test('a signed-in user gets the layout frame with no tab open', async () => {
  answers['/api/me'] = signedIn;
  renderAt('/');

  expect(await screen.findByRole('complementary', { name: 'Library' })).toBeDefined();
  expect(screen.getByRole('heading', { name: 'Riffbook' })).toBeDefined();
  expect(screen.getByRole('main').textContent).toBe('No tab open.');
  expect(screen.getByText('player@example.com')).toBeDefined();
  expect(screen.getByRole('button', { name: 'Sign out' })).toBeDefined();
});

test('the tab route opens the tab inside the frame, and the Riffbook link closes it', async () => {
  answers['/api/me'] = signedIn;
  answers['/api/tabs/5f0c'] = status(404);
  answers['/api/tabs/5f0c/content'] = status(404);
  renderAt('/tabs/5f0c');

  expect((await screen.findByRole('alert')).textContent).toBe('This tab does not exist. It may have been deleted.');
  expect(screen.getByRole('complementary', { name: 'Library' })).toBeDefined();

  fireEvent.click(screen.getByRole('link', { name: 'Riffbook' }));
  expect(screen.getByRole('main').textContent).toBe('No tab open.');
});

test('the Lessons key opens the list of saved lessons inside the frame', async () => {
  answers['/api/me'] = signedIn;
  renderAt('/');

  const lessons = await screen.findByRole('link', { name: 'Lessons' });
  expect(lessons.getAttribute('aria-current')).toBeNull();
  fireEvent.click(lessons);

  expect(screen.getByRole('heading', { name: 'Lessons' })).toBeDefined();
  expect(screen.getByRole('link', { name: 'Lessons' }).getAttribute('aria-current')).toBe('page');
  const list = screen.getByRole('list', { name: 'Lessons' });
  expect([...list.querySelectorAll('a')].map((link) => `${link.textContent} ${link.getAttribute('href')}`)).toEqual([
    'The A minor pentatonic shape /lessons/pentatonic-shape',
    'Changing from A minor to C /lessons/am-to-c',
    'Gravel Road riff /lessons/gravel-road',
  ]);
  expect(screen.getByRole('complementary', { name: 'Library' })).toBeDefined();
});

test('a saved lesson opens at its own address', async () => {
  answers['/api/me'] = signedIn;
  answers['/lesson-files/am-to-c.lesson.txt'] = () => new Response('One sentence.\nroot = Lesson([])', { status: 200 });
  answers['/voices/voices.json'] = status(404);
  renderAt('/lessons/am-to-c');

  expect(await screen.findByRole('heading', { name: 'Changing from A minor to C' })).toBeDefined();
  expect(await screen.findByRole('button', { name: 'Start' })).toBeDefined();
  expect(screen.getByRole('link', { name: 'Lessons' }).getAttribute('aria-current')).toBe('page');
});

test('a lesson that does not exist says so and leads back to the lessons', async () => {
  answers['/api/me'] = signedIn;
  renderAt('/lessons/nowhere');

  expect((await screen.findByRole('alert')).textContent).toBe('This lesson does not exist.');
  fireEvent.click(screen.getByRole('link', { name: 'All lessons' }));
  expect(screen.getByRole('list', { name: 'Lessons' })).toBeDefined();
});

test('the lessons are behind sign-in, as the rest of the app is', async () => {
  answers['/api/me'] = status(401);
  renderAt('/lessons/am-to-c');

  expect(await screen.findByRole('link', { name: 'Sign in with Google' })).toBeDefined();
  expect(screen.queryByRole('heading', { name: 'Changing from A minor to C' })).toBeNull();
});

test('a signed-in user who opens the sign-in screen is sent to the library', async () => {
  answers['/api/me'] = signedIn;
  renderAt('/sign-in');

  expect(await screen.findByRole('complementary', { name: 'Library' })).toBeDefined();
  expect(screen.queryByRole('link', { name: 'Sign in with Google' })).toBeNull();
});

test('an unknown address shows the not-found screen', async () => {
  answers['/api/me'] = signedIn;
  renderAt('/nowhere');

  expect(await screen.findByText('This page does not exist.')).toBeDefined();
  expect(screen.getByRole('link', { name: 'Go to the library' }).getAttribute('href')).toBe('/');
});

test('a slow answer shows "Waking the server" until the session arrives', async () => {
  vi.useFakeTimers();
  let answer!: (response: Response) => void;
  answers['/api/me'] = () => new Promise((resolve) => (answer = resolve));
  renderAt('/');

  await act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS - 1));
  expect(screen.getByRole('status').textContent).toBe('');
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(screen.getByRole('status').textContent).toBe('Waking the server. This can take about a minute.');

  await act(async () => answer(await signedIn()));
  expect(screen.getByRole('complementary', { name: 'Library' })).toBeDefined();
  expect(screen.getByRole('status').textContent).toBe('');
});

test('the session is asked for again while the server is not ready', async () => {
  vi.useFakeTimers();
  answers['/api/me'] = status(503);
  renderAt('/');

  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByRole('status').textContent).toMatch(/^Waking the server/);

  answers['/api/me'] = signedIn;
  await act(() => vi.advanceTimersByTimeAsync(RETRY_EVERY_MS));
  expect(screen.getByRole('complementary', { name: 'Library' })).toBeDefined();
  expect(fetchMock.mock.calls.filter(([input]) => input === '/api/me')).toHaveLength(2);
});

test('a server that never wakes leaves a Try again button that reloads the session', async () => {
  vi.useFakeTimers();
  answers['/api/me'] = status(503);
  renderAt('/');

  await act(() => vi.advanceTimersByTimeAsync(GIVE_UP_AFTER_MS));
  expect(screen.getByRole('alert').textContent).toBe('Riffbook could not load your account.');

  answers['/api/me'] = signedIn;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByRole('complementary', { name: 'Library' })).toBeDefined();
});

test('an answer that is not a user counts as a failed load, not a session', async () => {
  answers['/api/me'] = () => new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
  renderAt('/');

  expect((await screen.findByRole('alert')).textContent).toBe('Riffbook could not load your account.');
});

test('Sign out posts to the API with the CSRF header and returns to the sign-in screen', async () => {
  answers['/api/me'] = signedIn;
  answers['/api/auth/logout'] = status(204);
  renderAt('/');

  fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));

  expect(await screen.findByRole('link', { name: 'Sign in with Google' })).toBeDefined();
  const [, init] = fetchMock.mock.calls.find(([input]) => input === '/api/auth/logout')!;
  expect(init?.method).toBe('POST');
  expect(new Headers(init?.headers).get('X-Riffbook')).toBe('1');
});

test('a failed sign-out keeps the session and says so', async () => {
  answers['/api/me'] = signedIn;
  answers['/api/auth/logout'] = () => Promise.reject(new TypeError('Failed to fetch'));
  renderAt('/');

  fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));

  expect((await screen.findByRole('alert')).textContent).toBe('Could not sign out. Try again.');
  expect(screen.getByText('player@example.com')).toBeDefined();
});

/** Applies the app's layout as on a screen wider than a phone. jsdom has no width, so the media rules are picked here. */
function applyWideLayout() {
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent = appStyles;
  const wide = Array.from(style.sheet!.cssRules)
    .filter((rule) => rule instanceof CSSMediaRule)
    .filter((rule) => rule.media.mediaText.includes('min-width'))
    .flatMap((rule) => Array.from(rule.cssRules, (inner) => inner.cssText));
  style.textContent = wide.join('\n');
  onTestFinished(() => style.remove());
}

test('on a wide screen the right column fills all three rows, with a tab open or not', async () => {
  answers['/api/me'] = signedIn;
  answers['/api/tabs/1'] = status(404);
  answers['/api/tabs/1/content'] = status(404);
  applyWideLayout();
  renderAt('/');

  const rows = async () => {
    await screen.findByRole('complementary', { name: 'Library' });
    return getComputedStyle(screen.getByRole('main')).getPropertyValue('grid-row');
  };
  expect(await rows()).toBe('1 / -1');

  cleanup();
  renderAt('/tabs/1');
  expect(await rows()).toBe('1 / -1');
});
