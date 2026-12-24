// Client for the Riffbook API. The app and the API share one origin, so
// requests use relative /api paths and the session cookie travels with them.

/** A request still unanswered after this long marks the server as waking. */
export const SLOW_AFTER_MS = 3_000;
/** Pause between attempts while the server is not ready. */
export const RETRY_EVERY_MS = 3_000;
/** The host can take about a minute to wake; stop waiting after this long. */
export const GIVE_UP_AFTER_MS = 90_000;

/** Statuses a gateway gives while the API behind it is still starting. */
const NOT_READY = new Set([502, 503, 504]);

/** The API answered with an error status. */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`The API answered with status ${status}`);
    this.name = 'ApiError';
    this.status = status;
  }
}

/** The API gave no usable answer: no connection, an unreadable body, or it never finished waking. */
export class ServerUnreachableError extends Error {
  constructor() {
    super('The API did not answer');
    this.name = 'ServerUnreachableError';
  }
}

export type ApiOptions = {
  method?: string;
  /** Sent as JSON, or as multipart when it is a FormData. */
  body?: unknown;
  signal?: AbortSignal;
};

type Listener = () => void;

let slowRequests = 0;
const wakingListeners = new Set<Listener>();
const unauthorizedListeners = new Set<Listener>();

function changeSlowRequests(by: number) {
  slowRequests += by;
  wakingListeners.forEach((listener) => listener());
}

/** True while a request is slow or being retried, so the server is likely waking. */
export function isServerWaking() {
  return slowRequests > 0;
}

export function subscribeToServerWaking(listener: Listener) {
  wakingListeners.add(listener);
  return () => {
    wakingListeners.delete(listener);
  };
}

/** Calls the listener whenever the API answers 401, which means the session is gone. */
export function onUnauthorized(listener: Listener) {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

function trackSlowRequest() {
  let marked = false;
  const mark = () => {
    if (!marked) {
      marked = true;
      changeSlowRequests(1);
    }
  };
  const timer = setTimeout(mark, SLOW_AFTER_MS);
  return {
    mark,
    done() {
      clearTimeout(timer);
      if (marked) {
        marked = false;
        changeSlowRequests(-1);
      }
    },
  };
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });
}

// A 401 tells the session it has ended; any other error status is thrown.
function checkStatus(response: Response) {
  if (response.status === 401) {
    unauthorizedListeners.forEach((listener) => listener());
  }
  if (!response.ok) {
    throw new ApiError(response.status);
  }
}

// Reading a body can fail part way through, which is the same to the app as no answer.
async function readBody<T>(read: () => Promise<T>, caller?: AbortSignal): Promise<T> {
  try {
    return await read();
  } catch {
    if (caller?.aborted) {
      throw caller.reason;
    }
    throw new ServerUnreachableError();
  }
}

async function readAnswer(response: Response, caller?: AbortSignal): Promise<unknown> {
  checkStatus(response);
  const type = response.headers.get('Content-Type') ?? '';
  if (!type.includes('json')) {
    return undefined;
  }
  return readBody(() => response.json() as Promise<unknown>, caller);
}

/** A stored tab file as the API sends it. */
export type TabFile = {
  bytes: Uint8Array;
  /** The API's name for the format, from its X-Tab-Format header, or null when it sent none. */
  format: string | null;
};

async function readFile(response: Response, caller?: AbortSignal): Promise<TabFile> {
  checkStatus(response);
  const bytes = await readBody(async () => new Uint8Array(await response.arrayBuffer()), caller);
  return { bytes, format: response.headers.get('X-Tab-Format') };
}

/**
 * Calls the API and returns the parsed JSON answer, or undefined when the
 * answer has no JSON body. The answer is untyped; callers check its shape.
 *
 * A GET is retried while the server is not ready, for up to GIVE_UP_AFTER_MS.
 * Other methods are sent once, because repeating them could apply a change twice.
 */
export function api(path: string, options: ApiOptions = {}): Promise<unknown> {
  return send(path, options, 'application/json', readAnswer);
}

/**
 * Downloads a tab's file from GET /api/tabs/{id}/content. It waits for a
 * waking server the same way `api` does.
 */
export function apiFile(path: string, options: { signal?: AbortSignal } = {}): Promise<TabFile> {
  return send(path, options, 'application/octet-stream', readFile);
}

async function send<T>(
  path: string,
  options: ApiOptions,
  accept: string,
  read: (response: Response, caller?: AbortSignal) => Promise<T>,
): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();
  const headers = new Headers({ Accept: accept });
  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(options.body);
  }
  if (method !== 'GET' && method !== 'HEAD') {
    // The API refuses state-changing requests without this header (CSRF guard).
    headers.set('X-Riffbook', '1');
  }

  const caller = options.signal;
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (caller?.aborted) {
    abort();
  }
  caller?.addEventListener('abort', abort);
  const giveUpTimer = setTimeout(abort, GIVE_UP_AFTER_MS);
  const slow = trackSlowRequest();

  try {
    for (;;) {
      const response = await fetch(path, {
        method,
        headers,
        body,
        credentials: 'same-origin',
        signal: controller.signal,
      }).catch(() => undefined);
      if (caller?.aborted) {
        throw caller.reason;
      }
      if (response && !NOT_READY.has(response.status)) {
        return await read(response, caller);
      }
      if (controller.signal.aborted || method !== 'GET') {
        throw new ServerUnreachableError();
      }
      slow.mark();
      await wait(RETRY_EVERY_MS, controller.signal);
      if (caller?.aborted) {
        throw caller.reason;
      }
      if (controller.signal.aborted) {
        throw new ServerUnreachableError();
      }
    }
  } finally {
    clearTimeout(giveUpTimer);
    caller?.removeEventListener('abort', abort);
    slow.done();
  }
}
