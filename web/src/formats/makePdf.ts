/** Writes small PDFs for the tests, so that no PDF file has to be kept in the repository. */

const fonts = { courier: 'Courier', helvetica: 'Helvetica', times: 'Times-Roman' };

export type TestFont = keyof typeof fonts;

export interface TestPage {
  /** Drawing commands, see `textAt`. */
  content: string[];
  rotate?: 0 | 90 | 180 | 270;
}

/** Text at one place, in points from the bottom left corner of an A4 page. */
export function textAt(x: number, y: number, text: string, { font = 'courier' as TestFont, size = 10 } = {}): string {
  return `BT /${font} ${size} Tf ${x} ${y} Td (${escape(text)}) Tj ET`;
}

/** One line below the other. */
export function linesAt(
  x: number,
  y: number,
  lines: string[],
  { font = 'courier' as TestFont, size = 10, leading = 12 } = {},
): string[] {
  return lines.map((line, i) => textAt(x, y - i * leading, line, { font, size }));
}

/** Text with every character put in place on its own, `pitch` points apart. Spaces are not written. */
export function spreadAt(
  x: number,
  y: number,
  text: string,
  pitch: number,
  { font = 'helvetica' as TestFont, size = 10 } = {},
): string {
  return [...text]
    .map((character, i) => (character === ' ' ? '' : textAt(x + i * pitch, y, character, { font, size })))
    .filter(Boolean)
    .join('\n');
}

export function makePdf(pages: TestPage[], { encrypted = false } = {}): Uint8Array {
  const fontNames = Object.keys(fonts) as TestFont[];
  const firstPage = 3 + fontNames.length;
  const resources = `<< /Font << ${fontNames.map((name, i) => `/${name} ${3 + i} 0 R`).join(' ')} >> >>`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${firstPage + i * 2} 0 R`).join(' ')}] >>`,
    ...fontNames.map(
      (name) => `<< /Type /Font /Subtype /Type1 /BaseFont /${fonts[name]} /Encoding /WinAnsiEncoding >>`,
    ),
    ...pages.flatMap(({ content, rotate = 0 }, i) => {
      const stream = content.join('\n');
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate ${rotate} /Resources ${resources} /Contents ${firstPage + i * 2 + 1} 0 R >>`,
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
      ];
    }),
  ];

  let trailer = `/Size ${objects.length + 1} /Root 1 0 R`;
  if (encrypted) {
    // Keys that no password fits. A reader finds out from them that it needs one.
    const key = '5a'.repeat(32);
    trailer += ` /Encrypt << /Filter /Standard /V 1 /R 2 /O <${key}> /U <${key}> /P -4 >> /ID [<00> <00>]`;
  }

  let file = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const offset = file.length;
    file += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const table = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}trailer\n<< ${trailer} >>\nstartxref\n${file.length}\n%%EOF\n`;
  return Uint8Array.from(file, (character) => character.charCodeAt(0));
}

function escape(text: string): string {
  return text.replace(/[\\()]/g, '\\$&');
}
