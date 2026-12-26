import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router';
import { expect, test, vi } from 'vitest';
import { Faceplate } from './Faceplate.tsx';
import { Field } from './Field.tsx';
import { GlassDisplay } from './GlassDisplay.tsx';
import { Knob } from './Knob.tsx';
import { LitButton } from './LitButton.tsx';
import { PlayKey } from './PlayKey.tsx';
import { Selector } from './Selector.tsx';
import { SoftKey } from './SoftKey.tsx';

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

test('a key that links to the open route says so', () => {
  render(
    <MemoryRouter>
      <LitButton to="/lessons" current>
        Lessons
      </LitButton>
      <LitButton to="/tabs/7" current={false}>
        Open
      </LitButton>
    </MemoryRouter>,
  );

  expect(screen.getByRole('link', { name: 'Lessons' }).getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('link', { name: 'Open' }).getAttribute('aria-current')).toBeNull();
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

test('a disabled key cannot be pressed', () => {
  const onClick = vi.fn();
  render(
    <LitButton disabled onClick={onClick}>
      Import
    </LitButton>,
  );

  const key = screen.getByRole('button', { name: 'Import' }) as HTMLButtonElement;
  fireEvent.click(key);

  expect(key.disabled).toBe(true);
  expect(onClick).not.toHaveBeenCalled();
});

test('a soft key is a button, with a fuller name when given', () => {
  const onClick = vi.fn();
  render(
    <SoftKey label="Rename or delete Two Bar Walk" onClick={onClick}>
      More
    </SoftKey>,
  );

  const key = screen.getByRole('button', { name: 'Rename or delete Two Bar Walk' }) as HTMLButtonElement;
  fireEvent.click(key);

  expect(key.type).toBe('button');
  expect(onClick).toHaveBeenCalledTimes(1);
});

test('a soft key that switches something says whether it is on', () => {
  const { rerender } = render(
    <SoftKey pressed={true} onClick={() => {}}>
      Loop
    </SoftKey>,
  );
  expect(screen.getByRole('button', { name: 'Loop', pressed: true })).toBeDefined();

  rerender(
    <SoftKey pressed={false} onClick={() => {}}>
      Loop
    </SoftKey>,
  );
  expect(screen.getByRole('button', { name: 'Loop', pressed: false })).toBeDefined();

  rerender(<SoftKey onClick={() => {}}>Loop</SoftKey>);
  expect(screen.getByRole('button', { name: 'Loop' }).getAttribute('aria-pressed')).toBeNull();
});

test('a soft key without onClick sends the form it is in', () => {
  const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
  render(
    <form onSubmit={onSubmit}>
      <SoftKey>Save</SoftKey>
      <SoftKey disabled>Saving</SoftKey>
    </form>,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Save' }));

  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect((screen.getByRole('button', { name: 'Saving' }) as HTMLButtonElement).disabled).toBe(true);
});

test('a field reports what is typed and shows it as typed', () => {
  const onChange = vi.fn();
  render(<Field label="Title" value="Two Bar Walk" maxLength={200} onChange={onChange} />);

  const field = screen.getByRole('textbox', { name: 'Title' }) as HTMLInputElement;
  fireEvent.change(field, { target: { value: 'Three Bar Walk' } });

  expect(onChange).toHaveBeenCalledExactlyOnceWith('Three Bar Walk');
  expect(field.value).toBe('Two Bar Walk');
  expect(field.maxLength).toBe(200);
  expect(field.classList.contains('as-typed')).toBe(true);
});

test('a search field is a search box', () => {
  render(<Field search label="Search tabs" placeholder="Search" value="" onChange={() => {}} />);

  const field = screen.getByRole('searchbox', { name: 'Search tabs' }) as HTMLInputElement;
  expect(field.type).toBe('search');
  expect(field.placeholder).toBe('Search');
});

test('the play key is named for what a press will do, and runs its action', () => {
  const onClick = vi.fn();
  const { rerender } = render(<PlayKey playing={false} onClick={onClick} />);

  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  expect(onClick).toHaveBeenCalledTimes(1);

  rerender(<PlayKey playing onClick={onClick} />);
  expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  expect(onClick).toHaveBeenCalledTimes(2);
});

test('the sign drawn on the play key adds nothing for a screen reader', () => {
  render(<PlayKey playing={false} onClick={() => {}} />);

  expect(screen.getByRole('button', { name: 'Play' }).querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
});

test('a disabled play key cannot be pressed', () => {
  const onClick = vi.fn();
  render(<PlayKey playing={false} disabled onClick={onClick} />);

  const key = screen.getByRole('button', { name: 'Play' }) as HTMLButtonElement;
  expect(key.disabled).toBe(true);
  fireEvent.click(key);
  expect(onClick).not.toHaveBeenCalled();
});
