import type { ReactNode, Ref } from 'react';

type SoftKeyProps = {
  children: ReactNode;
  /** Left out on the key that sends a form. */
  onClick?: () => void;
  /** A fuller name for screen readers when the word on the key is short. */
  label?: string;
  disabled?: boolean;
  /** Given to a key that switches something on and off: it is lit while on. */
  pressed?: boolean;
  ref?: Ref<HTMLButtonElement>;
};

/**
 * A key shown in a glass window: a word in a thin lit frame. Without `onClick`
 * it sends the form it is in. With `pressed` it is a toggle, lit while on.
 */
export function SoftKey({ children, onClick, label, disabled, pressed, ref }: SoftKeyProps) {
  return (
    <button
      ref={ref}
      type={onClick ? 'button' : 'submit'}
      className="soft-key"
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
