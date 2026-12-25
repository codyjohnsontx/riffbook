/** Reads the tab in a PDF. Runs in `textPdf.worker.ts`; the app calls `readTextPdf` in `textPdf.ts`. */

import { getDocument, PasswordException } from 'pdfjs-dist/legacy/build/pdf.mjs';
// Sets `globalThis.pdfjsWorker`, which makes pdf.js parse right here instead of starting a worker of its own.
import 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import { readPageGlyphs, type PdfPage } from './pdfGlyphs.ts';
import { layOutPages } from './pdfLines.ts';
import { maxTextPdfPages, type TextPdfIssue, type TextPdfResult } from './textPdf.ts';
import { maxTextTabLength, readTextTab } from './textTab.ts';

const noTextMessage =
  'This PDF is a picture, with no text to read. A scanning app that exports MusicXML can turn it into a file that Riffbook opens.';

/** Takes over the bytes: the array is empty afterwards. */
export async function readPdf(data: Uint8Array): Promise<TextPdfResult> {
  const task = getDocument({
    data,
    // Only text is wanted, so images are skipped and nothing is fetched or drawn.
    maxImageSize: 0,
    useWasm: false,
    useSystemFonts: false,
    disableFontFace: true,
    isOffscreenCanvasSupported: false,
    verbosity: 0,
  });
  try {
    const pdf = await task.promise;
    const pageCount = pdf.numPages;
    if (pageCount > maxTextPdfPages) {
      return { status: 'too-many-pages', pageCount, maxPages: maxTextPdfPages };
    }

    const pages: PdfPage[] = [];
    const unreadable: number[] = [];
    let glyphsLeft = maxTextTabLength;
    for (let number = 1; number <= pageCount; number++) {
      let page: PdfPage | null;
      try {
        const proxy = await pdf.getPage(number);
        page = await readPageGlyphs(proxy, glyphsLeft);
        proxy.cleanup();
      } catch {
        unreadable.push(number);
        continue;
      }
      if (!page) return { status: 'too-long', maxLength: maxTextTabLength };
      glyphsLeft -= page.glyphs.length + page.slanted;
      pages.push(page);
    }
    if (pages.length === 0) return { status: 'damaged' };
    return readPages(pages, unreadable, pageCount);
  } catch (error) {
    return { status: error instanceof PasswordException ? 'password' : 'damaged' };
  } finally {
    await task.destroy();
  }
}

function readPages(pages: PdfPage[], unreadable: number[], pageCount: number): TextPdfResult {
  const hasText = pages.some(({ glyphs, slanted }) => slanted > 0 || glyphs.some(({ text }) => text !== ' '));
  if (!hasText) return unreadable.length ? { status: 'damaged' } : { status: 'no-text', pageCount, message: noTextMessage };

  const layout = layOutPages(pages, maxTextTabLength);
  if (!layout) return { status: 'too-long', maxLength: maxTextTabLength };
  const text = layout.lines.join('\n');
  const tab = readTextTab(text);
  if (tab.status === 'too-long') return tab;

  const issues: TextPdfIssue[] = [
    ...unreadable.map((page) => ({
      kind: 'layout' as const,
      page,
      // There is no line after a damaged last page.
      line: Math.min(layout.lines.length, 1 + layout.pages.filter((other) => other < page).length),
      column: 1,
      text: '',
      message: `Page ${page} is damaged and was left out.`,
    })),
    ...layout.issues.map((issue) => ({
      ...issue,
      kind: 'layout' as const,
      page: layout.pages[issue.line - 1],
      column: 1,
    })),
    ...tab.issues.map((issue) => ({ ...issue, page: layout.pages[issue.line - 1] })),
  ].sort((a, b) => a.line - b.line || a.column - b.column);
  return { ...tab, issues, text, pageCount };
}
