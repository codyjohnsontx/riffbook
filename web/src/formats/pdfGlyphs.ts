/** Collects the characters of a PDF page and where they stand, from the drawing commands pdf.js returns. */

import { OPS, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** Positions are in points on the upright page, from its top left corner. */
export interface PdfGlyph {
  /** One character. Every kind of space is a plain space. */
  text: string;
  /** Left edge. */
  x: number;
  width: number;
  /** Baseline. */
  y: number;
  /** Font size. */
  size: number;
}

export interface PdfPage {
  number: number;
  glyphs: PdfGlyph[];
  /** How many characters were skipped because they do not run from left to right. */
  slanted: number;
}

type Matrix = readonly [number, number, number, number, number, number];

/** What pdf.js gives for one character. Its type declarations leave this out. */
interface FontGlyph {
  unicode: string;
  /** In units of the font matrix. */
  width: number;
  isSpace: boolean;
}

interface Font {
  fontMatrix?: Matrix;
  vertical?: boolean;
}

interface TextState {
  matrix: Matrix;
  font: Font | null;
  fontSize: number;
  charSpacing: number;
  wordSpacing: number;
  scale: number;
  leading: number;
  rise: number;
}

const identity: Matrix = [1, 0, 0, 1, 0, 0];

/** Returns null when the page has more than `maxGlyphs` characters. */
export async function readPageGlyphs(page: PDFPageProxy, maxGlyphs: number): Promise<PdfPage | null> {
  // 0 leaves annotations out.
  const { fnArray, argsArray } = await page.getOperatorList({ annotationMode: 0 });
  const viewport = page.getViewport({ scale: 1 });
  const glyphs: PdfGlyph[] = [];
  let slanted = 0;

  let state: TextState = {
    matrix: viewport.transform as unknown as Matrix,
    font: null,
    fontSize: 0,
    charSpacing: 0,
    wordSpacing: 0,
    scale: 1,
    leading: 0,
    rise: 0,
  };
  const saved: TextState[] = [];
  let textMatrix = identity;
  let lineMatrix = identity;

  const moveLine = (x: number, y: number) => {
    lineMatrix = multiply(lineMatrix, [1, 0, 0, 1, x, y]);
    textMatrix = lineMatrix;
  };
  const setFont = (name: string, size: number) => {
    const font: Font | null = page.commonObjs.has(name) ? page.commonObjs.get(name) : null;
    state = { ...state, font, fontSize: size };
  };

  const show = (items: (FontGlyph | number)[]) => {
    const { fontSize, scale } = state;
    const unit = state.font?.fontMatrix?.[0] ?? 0.001;
    for (const item of items) {
      if (typeof item === 'number') {
        textMatrix = multiply(textMatrix, [1, 0, 0, 1, (-item / 1000) * fontSize * scale, 0]);
        continue;
      }
      const advance = item.width * unit * fontSize * scale;
      const [a, b, c, d, x, y] = multiply(multiply(state.matrix, textMatrix), [1, 0, 0, 1, 0, state.rise]);
      const spacing = state.charSpacing + (item.isSpace ? state.wordSpacing : 0);
      textMatrix = multiply(textMatrix, [1, 0, 0, 1, advance + spacing * scale, 0]);

      const size = Math.hypot(c, d) * Math.abs(fontSize);
      const width = a * advance;
      const isOnPage = x + width > 0 && x < viewport.width && y > 0 && y < viewport.height;
      // Also false for positions that are not numbers.
      if (!isOnPage || !(size > 0) || !item.unicode) continue;
      if (state.font?.vertical || !(width >= 0) || Math.abs(b) > Math.abs(a) * 0.02) {
        if (item.unicode.trim()) slanted++;
        continue;
      }
      // A ligature stands for several characters.
      const characters = [...(item.unicode.trim() || ' ')];
      const share = width / characters.length;
      characters.forEach((text, n) => glyphs.push({ text, x: x + n * share, width: share, y, size }));
    }
  };

  for (const [i, operator] of fnArray.entries()) {
    const args = argsArray[i];
    switch (operator) {
      case OPS.save:
        saved.push(state);
        break;
      case OPS.restore:
      case OPS.paintFormXObjectEnd:
        state = saved.pop() ?? state;
        break;
      case OPS.transform:
        state = { ...state, matrix: multiply(state.matrix, args) };
        break;
      case OPS.paintFormXObjectBegin:
        saved.push(state);
        if (args[0]) state = { ...state, matrix: multiply(state.matrix, args[0]) };
        break;
      case OPS.setGState:
        for (const [key, value] of args[0]) {
          if (key === 'Font') setFont(value[0], value[1]);
        }
        break;
      case OPS.beginText:
        textMatrix = lineMatrix = identity;
        break;
      case OPS.setFont:
        setFont(args[0], args[1]);
        break;
      case OPS.setCharSpacing:
        state = { ...state, charSpacing: args[0] };
        break;
      case OPS.setWordSpacing:
        state = { ...state, wordSpacing: args[0] };
        break;
      case OPS.setHScale:
        state = { ...state, scale: args[0] / 100 };
        break;
      case OPS.setLeading:
        // As written in the file. The canvas code of pdf.js flips the sign, this does not.
        state = { ...state, leading: args[0] };
        break;
      case OPS.setTextRise:
        state = { ...state, rise: args[0] };
        break;
      case OPS.moveText:
        moveLine(args[0], args[1]);
        break;
      case OPS.setLeadingMoveText:
        state = { ...state, leading: -args[1] };
        moveLine(args[0], args[1]);
        break;
      case OPS.setTextMatrix:
        textMatrix = lineMatrix = args[0];
        break;
      case OPS.nextLine:
        moveLine(0, -state.leading);
        break;
      case OPS.showText:
        show(args[0]);
        break;
    }
    if (glyphs.length + slanted > maxGlyphs) return null;
  }
  return { number: page.pageNumber, glyphs, slanted };
}

function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}
