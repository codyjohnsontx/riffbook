import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { App } from './App.tsx';

test('renders the Riffbook frame', () => {
  render(<App />);

  expect(screen.getByRole('heading', { name: 'Riffbook' })).toBeDefined();
  expect(screen.getByRole('complementary', { name: 'Library' })).toBeDefined();
  expect(screen.getByRole('main')).toBeDefined();
});
