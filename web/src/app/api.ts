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
  /** The API's own reason, written for the person, when it gave one. */
  readonly detail?: string;

  constructor(status: number, detail?: string) {
    super(`The API answered with status ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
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

/** The `detail` of a problem details answer, which is how the API explains a refusal. */
function reasonIn(answer: unknown) {
  const detail = typeof answer === 'object' && answer !== null ? (answer as { detail?: unknown }).detail : undefined;
  return typeof detail === 'string' && detail !== '' ? detail : undefined;
}

async function readAnswer(response: Response, caller?: AbortSignal): Promise<unknown> {
  if (response.status === 401) {
    unauthorizedListeners.forEach((listener) => listener());
  }
  const type = response.headers.get('Content-Type') ?? '';
  if (!response.ok) {
    const answer: unknown = type.includes('json') ? await response.json().catch(() => undefined) : undefined;
    if (caller?.aborted) {
      throw caller.reason;
    }
    throw new ApiError(response.status, reasonIn(answer));
  }
  if (!type.includes('json')) {
    return undefined;
  }
  try {
    return await response.json();
  } catch {
    if (caller?.aborted) {
      throw caller.reason;
    }
    throw new ServerUnreachableError();
  }
}

/**
 * Calls the API and returns the parsed JSON answer, or undefined when the
 * answer has no JSON body. The answer is untyped; callers check its shape.
 *
 * A GET is retried while the server is not ready, for up to GIVE_UP_AFTER_MS.
 * Other methods are sent once, because repeating them could apply a change twice.
 */
export async function api(path: string, options: ApiOptions = {}): Promise<unknown> {
  const method = (options.method ?? 'GET').toUpperCase();
  const headers = new Headers({ Accept: 'application/json' });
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
        return await readAnswer(response, caller);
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

export type UploadOptions = {
  /** Called as the file leaves the device, with the bytes sent so far and the bytes to send. */
  onProgress?: (sent: number, total: number) => void;
  signal?: AbortSignal;
};

/**
 * Posts one file as multipart and returns the parsed JSON answer. It is sent
 * once, like any other change. This uses XMLHttpRequest because fetch cannot
 * report how much of a request body has been sent.
 *
 * It gives up after GIVE_UP_AFTER_MS without progress or an answer, so a slow
 * upload that is still moving is not cut off.
 */
export function upload(path: string, file: File, options: UploadOptions = {}): Promise<unknown> {
  const { onProgress, signal } = options;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    let giveUpTimer = setTimeout(abort, GIVE_UP_AFTER_MS);
    const settle = (finish: () => void) => {
      clearTimeout(giveUpTimer);
      signal?.removeEventListener('abort', abort);
      finish();
    };

    request.open('POST', path);
    request.setRequestHeader('Accept', 'application/json');
    request.setRequestHeader('X-Riffbook', '1');
    request.upload.onprogress = (event) => {
      clearTimeout(giveUpTimer);
      giveUpTimer = setTimeout(abort, GIVE_UP_AFTER_MS);
      onProgress?.(event.loaded, event.total);
    };
    request.onerror = () => settle(() => reject(new ServerUnreachableError()));
    request.onabort = () => settle(() => reject(signal?.aborted ? signal.reason : new ServerUnreachableError()));
    request.onload = () =>
      settle(() => {
        const { status } = request;
        if (NOT_READY.has(status)) {
          reject(new ServerUnreachableError());
          return;
        }
        if (status === 401) {
          unauthorizedListeners.forEach((listener) => listener());
        }
        let answer: unknown;
        try {
          answer = JSON.parse(request.responseText);
        } catch {
          // No JSON body. Fine after an error status, and not an answer after a good one.
        }
        if (status < 200 || status > 299) {
          reject(new ApiError(status, reasonIn(answer)));
        } else if (answer === undefined) {
          reject(new ServerUnreachableError());
        } else {
          resolve(answer);
        }
      });
    signal?.addEventListener('abort', abort);

    const form = new FormData();
    form.append('file', file, file.name);
    request.send(form);
  });
}
