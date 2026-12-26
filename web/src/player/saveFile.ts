// Hands a file made in the browser to the browser's own download.

/** How long the browser is given to start the download before the file's memory is freed. */
const FREE_AFTER_MS = 60_000;

/**
 * Downloads `bytes` as a file called `name`. The browser decides where it goes
 * and may ask first.
 */
export function saveFile(bytes: Uint8Array, name: string, mime: string) {
  // A copy, so the file is these bytes and nothing else of the memory they were cut from.
  const url = URL.createObjectURL(new Blob([bytes.slice()], { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // Freed later, not at once: some browsers read the file only after the click has returned.
  setTimeout(() => URL.revokeObjectURL(url), FREE_AFTER_MS);
}
