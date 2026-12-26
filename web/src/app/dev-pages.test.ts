import { expect, test } from 'vitest';
import app from './App.tsx?raw';

// The pages at the web root: the app's index.html and the development pages beside it.
const pages = Object.keys(import.meta.glob('/*.html'));

test('no development page takes the address of an app screen', () => {
  // The dev server answers an address with <address>.html when that file exists, before it tries the app.
  // A page called lessons.html did that to /lessons: typed in or reloaded, it showed the development page.
  const screens = new Set([...app.matchAll(/path="\/?([^"/:*]+)/g)].map(([, first]) => first));

  expect([...screens]).toContain('lessons');
  expect(pages).toContain('/index.html');
  expect(pages).toContain('/lessons-page.html');
  for (const screen of screens) {
    expect(pages).not.toContain(`/${screen}.html`);
  }
});
