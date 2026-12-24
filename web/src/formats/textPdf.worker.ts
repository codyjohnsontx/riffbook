import { readPdf } from './textPdfReader.ts';

// pdf.js also listens to this worker's messages and posts some of its own, so both sides use a named field.
self.addEventListener('message', async ({ data }: MessageEvent) => {
  if (!data.riffbookPdf) return;
  self.postMessage({ riffbookResult: await readPdf(data.riffbookPdf) });
});
