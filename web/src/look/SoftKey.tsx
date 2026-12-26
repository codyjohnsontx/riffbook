import type { ReactNode, Ref } from 'react';

type SoftKeyProps = {
  children: ReactNode;
  /** Left out on the key that sends a form. */
  onClick?: () => void;
  /** A fuller name for screen readers when the word on the key is short. */
  label?: string;
  /** The id of words elsewhere that say more about the key. A screen reader reads them after its name. */
  describedBy?: string;
  disabled?: boolean;
  ref?: Ref<HTMLButtonElement>;
};

/** A key shown in a glass window: a word in a thin lit frame. Without `onClick` it sends the form it is in. */
export function SoftKey({ children, onClick, label, describedBy, disabled, ref }: SoftKeyProps) {
  return (
    <button
      ref={ref}
      type={onClick ? 'button' : 'submit'}
      className="soft-key"
      aria-label={label}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
