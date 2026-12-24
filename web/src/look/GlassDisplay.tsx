import type { ReactNode } from 'react';

type GlassDisplayProps = {
  /** A title line across the top of the window. */
  status?: ReactNode;
  className?: string;
  children: ReactNode;
};

/** A dark glass window lit from inside. Wrap dimmer words in the `quiet` class. */
export function GlassDisplay({ status, className, children }: GlassDisplayProps) {
  return (
    <div className={className ? `glass ${className}` : 'glass'}>
      {status !== undefined && <div className="glass-status">{status}</div>}
      <div className="glass-body">{children}</div>
    </div>
  );
}
