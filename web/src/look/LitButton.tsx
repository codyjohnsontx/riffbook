import type { ReactNode, Ref } from 'react';
import { Link } from 'react-router';

type LitButtonProps = { children: ReactNode } & (
  | { href: string }
  | { to: string }
  | {
      onClick: () => void;
      pressed?: boolean;
      disabled?: boolean;
      /** For a key that opens something beside it: whether that is open now, and its id. */
      expanded?: boolean;
      controls?: string;
      ref?: Ref<HTMLButtonElement>;
    }
);

/**
 * A key on the faceplate. It is a button, or a link when given `href` (a full
 * page load) or `to` (a route in the app). A button with `pressed` is a
 * toggle: its cap is lit while it is on. A button with `expanded` opens
 * something beside it, named by `controls`: its cap is lit while that is open.
 * A `disabled` button is dimmed and cannot be pressed.
 */
export function LitButton(props: LitButtonProps) {
  const cap = <span className="key-cap">{props.children}</span>;
  if ('href' in props) {
    return (
      <a className="key" href={props.href}>
        {cap}
      </a>
    );
  }
  if ('to' in props) {
    return (
      <Link className="key" to={props.to}>
        {cap}
      </Link>
    );
  }
  const { ref, pressed, expanded, controls, disabled, onClick } = props;
  return (
    <button
      ref={ref}
      type="button"
      className="key"
      aria-pressed={pressed}
      aria-expanded={expanded}
      aria-controls={controls}
      disabled={disabled}
      onClick={onClick}
    >
      {cap}
    </button>
  );
}
