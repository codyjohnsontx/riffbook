// A stand-in for XMLHttpRequest in tests. It records what was sent and lets
// the test play the server: report progress, answer, or drop the connection.
type Handler = (() => void) | null;

export class FakeXhr {
  /** Every request sent since the last reset, oldest first. */
  static sent: FakeXhr[] = [];

  static reset() {
    FakeXhr.sent = [];
  }

  method = '';
  path = '';
  headers = new Headers();
  body: FormData | null = null;
  status = 0;
  responseText = '';
  upload: { onprogress: ((event: { loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: Handler = null;
  onerror: Handler = null;
  onabort: Handler = null;

  open(method: string, path: string) {
    this.method = method;
    this.path = path;
  }

  setRequestHeader(name: string, value: string) {
    this.headers.set(name, value);
  }

  send(body: FormData) {
    this.body = body;
    FakeXhr.sent.push(this);
  }

  abort() {
    this.onabort?.();
  }

  /** The file the request carries. */
  get file() {
    return this.body?.get('file') as File;
  }

  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ loaded, total });
  }

  answer(status: number, body?: unknown) {
    this.status = status;
    this.responseText = body === undefined ? '' : JSON.stringify(body);
    this.onload?.();
  }

  /** The connection dropped. */
  fail() {
    this.onerror?.();
  }
}
