import { useSyncExternalStore } from 'react';
import { GlassDisplay } from '../look/GlassDisplay.tsx';
import { isServerWaking, subscribeToServerWaking } from './api.ts';

/** Says so while a slow or retried request suggests the API host is waking from sleep. */
export function ServerNotice() {
  const waking = useSyncExternalStore(subscribeToServerWaking, isServerWaking);
  return (
    <div className="server-notice" role="status">
      {waking && (
        <GlassDisplay>
          <p>Waking the server. This can take about a minute.</p>
        </GlassDisplay>
      )}
    </div>
  );
}
