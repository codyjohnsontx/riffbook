import type { ReactNode } from 'react';

/** The brushed metal panel the controls and windows sit on, held by a screw in each corner. */
export function Faceplate({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={className ? `faceplate ${className}` : 'faceplate'}>
      <span className="faceplate-screw" aria-hidden="true" />
      <span className="faceplate-screw" aria-hidden="true" />
      <span className="faceplate-screw" aria-hidden="true" />
      <span className="faceplate-screw" aria-hidden="true" />
      {children}
    </div>
  );
}
