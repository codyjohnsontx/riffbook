import { useId } from 'react';

type SelectorProps = {
  /** Shown beside the window, and the list's name for screen readers. */
  name: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
};

/**
 * A small window that shows one choice from a list. It is a real select, so
 * it opens the device's own list and works by keyboard.
 */
export function Selector({ name, value, options, onChange }: SelectorProps) {
  const id = useId();
  return (
    <span className="selector">
      <label htmlFor={id}>{name}</label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </span>
  );
}
