/**
 * Reads tablature from a PDF that has its text in it, as opposed to a scan or a photo.
 *
 * The file is untrusted. It is parsed in a worker that is only loaded when this is called and is stopped when
 * it takes too long, and its size, page count and amount of text are capped.
 */

import type { TextTabIssue, TextTabIssueKind, TextTabResult } from './textTab.ts';

export const maxTextPdfBytes = 20_000_000;
export const maxTextPdfPages = 100;
const timeLimit = 30_000;

/** An issue of the text tab reader, or one about getting the text out of the PDF (`layout`). */
export interface TextPdfIssue extends Omit<TextTabIssue, 'kind'> {
  kind: TextTabIssueKind | 'layout';
  /** 1-based. `line` and `column` count in the `text` of the result, not on the page. */
  page: number;
}

interface FoundText {
  /** The text as it was given to the text tab reader. */
  text: string;
  pageCount: number;
  issues: TextPdfIssue[];
}

export type TextPdfResult =
  | (Omit<Extract<TextTabResult, { status: 'ok' }>, 'issues'> & FoundText)
  /** There is text, but no tab in it. */
  | ({ status: 'no-tab' } & FoundText)
  /** Only images or drawings, as in a scan. The message tells the player what to do instead. */
  | { status: 'no-text'; pageCount: number; message: string }
  /** The file does not open without a password. */
  | { status: 'password' }
  /** Damaged, or not a PDF. */
  | { status: 'damaged' }
  | { status: 'too-large'; maxBytes: number }
  | { status: 'too-many-pages'; pageCount: number; maxPages: number }
  | { status: 'too-long'; maxLength: number }
  | { status: 'timed-out' }
  /** The file could not be opened any more, or the reader could not be loaded, as when offline, or ran out of memory. */
  | { status: 'failed' };

export async function readTextPdf(file: Blob): Promise<TextPdfResult> {
  if (file.size > maxTextPdfBytes) return { status: 'too-large', maxBytes: maxTextPdfBytes };

  let worker: Worker | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const started = new Worker(new URL('./textPdf.worker.ts', import.meta.url), { type: 'module' });
    worker = started;
    return await new Promise<TextPdfResult>((resolve) => {
      timer = setTimeout(() => resolve({ status: 'timed-out' }), timeLimit);
      started.addEventListener('error', () => resolve({ status: 'failed' }));
      started.addEventListener('message', ({ data }: MessageEvent) => {
        if (data.riffbookResult) resolve(data.riffbookResult);
      });
      started.postMessage({ riffbookPdf: bytes }, [bytes.buffer]);
    });
  } catch {
    return { status: 'failed' };
  } finally {
    clearTimeout(timer);
    worker?.terminate();
  }
}
