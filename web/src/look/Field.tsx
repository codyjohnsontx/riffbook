import type { Ref } from 'react';

type FieldProps = {
  /** The field's name for screen readers. Leave it out when a visible label points at `id`. */
  label?: string;
  id?: string;
  value: string;
  onChange: (value: string) => void;
  /** A search box: the keyboard offers a search key and the browser a clear button. */
  search?: boolean;
  placeholder?: string;
  maxLength?: number;
  disabled?: boolean;
  ref?: Ref<HTMLInputElement>;
};

/** A place to type, drawn as a small glass window. What is typed shows as typed, not in capitals. */
export function Field({ label, id, value, onChange, search, placeholder, maxLength, disabled, ref }: FieldProps) {
  return (
    <input
      ref={ref}
      id={id}
      type={search ? 'search' : 'text'}
      className="field as-typed"
      aria-label={label}
      value={value}
      placeholder={placeholder}
      maxLength={maxLength}
      disabled={disabled}
      autoComplete="off"
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
