// A file name for an exported tab, made from the tab's title. A title is free
// text, so it can hold things a file name cannot: a slash, a line break, a name
// Windows keeps for a device. Nothing here needs alphaTab or React.

/** Used when nothing of the title can go in a file name. */
const FALLBACK = 'tab';
/** The most bytes of UTF-8 the name takes before its ending. File systems allow 255 for the whole name. */
const MAX_BYTES = 180;

/** Line breaks, tabs and other control characters, which become a space. */
const CONTROLS = /[\p{Cc}\p{Zl}\p{Zp}]/gu;
/** Marks that change the direction text is shown in. They could make a name read as another. */
const DIRECTION_MARKS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
/** Characters that part a path or a drive, which become a hyphen. */
const SEPARATORS = /[/\\:|]/g;
/** The other characters Windows does not allow in a file name. */
const NOT_ALLOWED = /[<>"?*]/g;
/** Names Windows keeps for devices, whatever follows the first dot. */
const DEVICE_NAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;

// Spaces and dots at either end: a name that starts with a dot is hidden on
// many systems, and Windows drops spaces and dots from the end.
function trimEnds(text: string) {
  return text.replace(/^[\s.]+|[\s.]+$/gu, '');
}

/** The letters of a text as a reader counts them, so an accent or an emoji is never cut in two. */
function letters(text: string) {
  return typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter().segment(text), (part) => part.segment)
    : Array.from(text);
}

function shorten(text: string) {
  const encoder = new TextEncoder();
  let kept = '';
  let bytes = 0;
  for (const letter of letters(text)) {
    bytes += encoder.encode(letter).length;
    if (bytes > MAX_BYTES) {
      break;
    }
    kept += letter;
  }
  return kept;
}

/**
 * A file name that every common system accepts: the title with what a file
 * name cannot hold taken out, then a dot and the ending.
 */
export function exportFileName(title: string, extension: string) {
  const cleaned = title
    .normalize('NFC')
    .replace(CONTROLS, ' ')
    .replace(DIRECTION_MARKS, '')
    .replace(SEPARATORS, '-')
    .replace(NOT_ALLOWED, '')
    .replace(/\s+/gu, ' ');
  let name = trimEnds(shorten(trimEnds(cleaned)));
  if (name === '') {
    name = FALLBACK;
  } else if (DEVICE_NAME.test(name.split('.')[0].trim())) {
    name = `${FALLBACK}-${name}`;
  }
  return `${name}.${extension}`;
}
