// Keeps the practice settings of each tab on the device, in IndexedDB. A
// browser can refuse storage (a private window, a full disk, a setting), and
// playing must not depend on it: loading then gives nothing and saving does
// nothing.
import type { Practice } from './practice.ts';

const DATABASE = 'riffbook-practice';
const STORE = 'settings';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('The practice settings are in use elsewhere'));
  });
}

/** Runs one request on the store and gives its result. The database is closed again afterwards. */
async function run<Result>(mode: IDBTransactionMode, ask: (store: IDBObjectStore) => IDBRequest<Result>) {
  const database = await open();
  try {
    return await new Promise<Result>((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = ask(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

/** The save before this one. Saves are made one after the other, so the last one asked for is the one kept. */
let saved: Promise<void> = Promise.resolve();

/**
 * What was kept for a tab, as it was saved, or null when nothing was kept or
 * the device gives no storage. It may be from an older version of the tab, so
 * fit it to the tab before using it (fitPractice in practice.ts).
 */
export async function loadPractice(tabId: string): Promise<unknown> {
  try {
    // A save still on its way is waited for, so a tab opened again straight away gets what was just kept.
    await saved;
    return (await run('readonly', (store) => store.get(tabId))) ?? null;
  } catch {
    return null;
  }
}

/** Keeps the settings of a tab. A device that gives no storage is not an error: the settings last until the tab is closed. */
export function savePractice(tabId: string, practice: Practice): Promise<void> {
  saved = saved.then(async () => {
    try {
      await run('readwrite', (store) => store.put(practice, tabId));
    } catch {
      // Nothing the person is doing depends on it.
    }
  });
  return saved;
}
