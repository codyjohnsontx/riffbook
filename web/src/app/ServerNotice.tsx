import { useSyncExternalStore } from 'react';
import { isServerWaking, subscribeToServerWaking } from './api.ts';

/** Says so while a slow or retried request suggests the API host is waking from sleep. */
export function ServerNotice() {
  const waking = useSyncExternalStore(subscribeToServerWaking, isServerWaking);
  return (
    <div role="status">
      {waking && <p className="server-notice">Waking the server. This can take about a minute.</p>}
    </div>
  );
}
