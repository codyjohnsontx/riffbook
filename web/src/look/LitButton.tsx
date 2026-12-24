import type { ReactNode } from 'react';
import { Link } from 'react-router';

type LitButtonProps = { children: ReactNode } & (
  | { href: string }
  | { to: string }
  | { onClick: () => void; pressed?: boolean; disabled?: boolean }
);

/**
 * A key on the faceplate. It is a button, or a link when given `href` (a full
 * page load) or `to` (a route in the app). A button with `pressed` is a
 * toggle: its cap is lit while it is on. A `disabled` button is dimmed and
 * cannot be pressed.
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
  return (
    <button type="button" className="key" aria-pressed={props.pressed} disabled={props.disabled} onClick={props.onClick}>
      {cap}
    </button>
  );
}
