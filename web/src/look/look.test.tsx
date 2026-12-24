import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router';
import { expect, test, vi } from 'vitest';
import { Faceplate } from './Faceplate.tsx';
import { GlassDisplay } from './GlassDisplay.tsx';
import { Knob } from './Knob.tsx';
import { LitButton } from './LitButton.tsx';
import { Selector } from './Selector.tsx';

function SpeedKnob({ start }: { start: number }) {
  const [speed, setSpeed] = useState(start);
  return <Knob name="Speed %" value={speed} min={50} max={100} step={5} onChange={setSpeed} />;
}

function dialAngle(slider: HTMLElement) {
  return slider.parentElement!.style.getPropertyValue('--deg');
}

test('a knob is a slider with a name, a value and its limits', () => {
  render(<SpeedKnob start={80} />);

  const slider = screen.getByRole('slider', { name: 'Speed %' }) as HTMLInputElement;
  expect(slider.type).toBe('range');
  expect(slider.value).toBe('80');
  expect(slider.min).toBe('50');
  expect(slider.max).toBe('100');
  expect(slider.step).toBe('5');
});

test('moving the slider reports the new value as a number and shows it', () => {
  const onChange = vi.fn();
  const { rerender } = render(<Knob name="Speed %" value={80} min={50} max={100} step={5} onChange={onChange} />);

  fireEvent.change(screen.getByRole('slider', { name: 'Speed %' }), { target: { value: '85' } });
  expect(onChange).toHaveBeenCalledExactlyOnceWith(85);

  rerender(<Knob name="Speed %" value={85} min={50} max={100} step={5} onChange={onChange} />);
  expect((screen.getByRole('slider', { name: 'Speed %' }) as HTMLInputElement).value).toBe('85');
  expect(screen.getByText('85')).toBeDefined();
});

test('the dial points down-left at the lowest value, straight up halfway and down-right at the highest', () => {
  render(<SpeedKnob start={50} />);
  const slider = screen.getByRole('slider', { name: 'Speed %' });
  expect(dialAngle(slider)).toBe('-135deg');

  fireEvent.change(slider, { target: { value: '75' } });
  expect(dialAngle(slider)).toBe('0deg');

  fireEvent.change(slider, { target: { value: '100' } });
  expect(dialAngle(slider)).toBe('135deg');
});

test('the value window beside a knob is not read out a second time', () => {
  render(<SpeedKnob start={80} />);

  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByText('80').getAttribute('aria-hidden')).toBe('true');
});

test('a key is a button that runs its action', () => {
  const onClick = vi.fn();
  render(<LitButton onClick={onClick}>Sign out</LitButton>);

  const key = screen.getByRole('button', { name: 'Sign out' });
  expect(key.getAttribute('aria-pressed')).toBeNull();
  fireEvent.click(key);
  expect(onClick).toHaveBeenCalledTimes(1);
});

test('a toggle key says whether it is on', () => {
  const { rerender } = render(
    <LitButton pressed={true} onClick={() => {}}>
      Notes
    </LitButton>,
  );
  expect(screen.getByRole('button', { name: 'Notes', pressed: true })).toBeDefined();

  rerender(
    <LitButton pressed={false} onClick={() => {}}>
      Notes
    </LitButton>,
  );
  expect(screen.getByRole('button', { name: 'Notes', pressed: false })).toBeDefined();
});

test('a disabled key cannot be pressed', () => {
  const onClick = vi.fn();
  render(
    <LitButton disabled onClick={onClick}>
      Prev bar
    </LitButton>,
  );

  const key = screen.getByRole('button', { name: 'Prev bar' }) as HTMLButtonElement;
  expect(key.disabled).toBe(true);
  fireEvent.click(key);
  expect(onClick).not.toHaveBeenCalled();
});

test('a selector is a named list that shows its choice and reports a new one', () => {
  const onChange = vi.fn();
  const options = [
    { value: '0', label: 'Guitar' },
    { value: '1', label: 'Bass' },
  ];
  render(<Selector name="Track" value="1" options={options} onChange={onChange} />);

  const list = screen.getByRole('combobox', { name: 'Track' }) as HTMLSelectElement;
  expect(list.value).toBe('1');
  expect([...list.options].map((option) => option.textContent)).toEqual(['Guitar', 'Bass']);

  fireEvent.change(list, { target: { value: '0' } });
  expect(onChange).toHaveBeenCalledExactlyOnceWith('0');
});

test('a key with an address is a link to it', () => {
  render(
    <MemoryRouter>
      <LitButton href="/api/auth/login">Sign in with Google</LitButton>
      <LitButton to="/tabs/7">Open</LitButton>
    </MemoryRouter>,
  );

  expect(screen.getByRole('link', { name: 'Sign in with Google' }).getAttribute('href')).toBe('/api/auth/login');
  expect(screen.getByRole('link', { name: 'Open' }).getAttribute('href')).toBe('/tabs/7');
});

test('a glass display shows its title line and what is put in it', () => {
  render(
    <GlassDisplay status="Gravel Road riff">
      <p>Bar 2</p>
    </GlassDisplay>,
  );

  expect(screen.getByText('Gravel Road riff')).toBeDefined();
  expect(screen.getByText('Bar 2')).toBeDefined();
});

test('the screws of a faceplate add nothing for a screen reader', () => {
  const { container } = render(
    <Faceplate>
      <p>Riffbook</p>
    </Faceplate>,
  );

  const shown = [...container.querySelectorAll('*')].filter((el) => !el.closest('[aria-hidden="true"]'));
  expect(shown.map((el) => el.textContent)).toEqual(['Riffbook', 'Riffbook']);
});
