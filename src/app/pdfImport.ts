// a pdf brought in as a page of its words, read with the same pdf.js that shows pdfs in pages. loaded only
// when a pdf is imported
import { getDocument, GlobalWorkerOptions, OPS } from 'pdfjs-dist';
import type { PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { pdfTextToMarkdown } from '../core/pdfText';
import type { PdfMark, PdfTextItem } from '../core/pdfText';

GlobalWorkerOptions.workerSrc = workerUrl;

const MAX_PAGES = 500;
// a page drawn out of more small shapes than this is a drawing, not a list
const MAX_MARKS = 2000;

type Matrix = [number, number, number, number, number, number];

const within = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];

// the small shapes a page draws, by following how it moves and scales what comes after
function smallShapes(operations: { fnArray: number[]; argsArray: unknown[][] }): PdfMark[] {
  const marks: PdfMark[] = [];
  const kept: Matrix[] = [];
  let at: Matrix = [1, 0, 0, 1, 0, 0];
  operations.fnArray.forEach((operation, index) => {
    const args = operations.argsArray[index];
    if (operation === OPS.save || operation === OPS.paintFormXObjectBegin) kept.push(at);
    if (operation === OPS.restore || operation === OPS.paintFormXObjectEnd) at = kept.pop() ?? at;
    if (operation === OPS.transform) at = within(at, args as unknown as Matrix);
    if (operation === OPS.paintFormXObjectBegin && args?.[0]) at = within(at, args[0] as Matrix);
    if (operation !== OPS.constructPath || args?.[0] === OPS.endPath || marks.length >= MAX_MARKS) return;
    const box = args?.[2] as Float32Array | null | undefined;
    if (!box) return;
    const corner = (x: number, y: number) => within(at, [1, 0, 0, 1, x, y]).slice(4) as [number, number];
    const [left, bottom] = corner(box[0]!, box[1]!);
    const [right, top] = corner(box[2]!, box[3]!);
    const width = Math.abs(right - left);
    const height = Math.abs(top - bottom);
    if (Math.max(width, height) < 1 || Math.max(width, height) > 24) return;
    const outline = args![0] === OPS.stroke || args![0] === OPS.closeStroke;
    marks.push({ x: (left + right) / 2, y: (top + bottom) / 2, width, height, outline });
  });
  return marks;
}

async function readPage(page: PDFPageProxy): Promise<{ items: PdfTextItem[]; marks: PdfMark[] }> {
  const content = await page.getTextContent();
  // reading how the page is drawn also brings its fonts, whose names say what is bold and what is code
  const operations = await page.getOperatorList();
  const looks = new Map<string, Pick<PdfTextItem, 'mono' | 'bold' | 'italic'>>();
  for (const [id, style] of Object.entries(content.styles)) {
    // a font that did not load leaves the words as they are
    const font = page.commonObjs.has(id)
      ? (page.commonObjs.get(id) as { name?: string; isMonospace?: boolean } | null)
      : null;
    const name = font?.name ?? '';
    looks.set(id, {
      mono:
        style.fontFamily === 'monospace' || font?.isMonospace === true || /mono|courier|consol/i.test(name),
      bold: /bold|black|heavy/i.test(name),
      italic: /italic|oblique/i.test(name),
    });
  }
  const items = content.items.flatMap((item): PdfTextItem[] => {
    if (!('str' in item)) return [];
    const [, turn, slant, scale, x, y] = item.transform as Matrix;
    const look = looks.get(item.fontName);
    // a font without an italic of its own is leaned over instead
    const italic = look?.italic || (turn === 0 && Math.abs(slant) > Math.abs(scale) * 0.1);
    const height = item.height || Math.hypot(slant, scale);
    return [{ text: item.str, x, y, width: item.width, height, ...look, italic }];
  });
  return { items, marks: smallShapes(operations) };
}

export async function pdfToMarkdown(data: Uint8Array): Promise<string> {
  const dataUrl = (folder: string) => new URL(`pdfjs/${folder}/`, document.baseURI).href;
  const loading = getDocument({
    data,
    enableXfa: false,
    cMapUrl: dataUrl('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: dataUrl('standard_fonts'),
    wasmUrl: dataUrl('wasm'),
    // the fonts' names come with them, and no picture is worth decoding for its words
    fontExtraProperties: true,
    maxImageSize: 1,
    verbosity: 0,
  });
  const pdf = await loading.promise;
  try {
    const pages: PdfTextItem[][] = [];
    const marks: PdfMark[][] = [];
    for (let number = 1; number <= Math.min(pdf.numPages, MAX_PAGES); number++) {
      const page = await pdf.getPage(number);
      const read = await readPage(page);
      pages.push(read.items);
      marks.push(read.marks);
      page.cleanup();
    }
    return pdfTextToMarkdown(pages, marks);
  } finally {
    void loading.destroy();
  }
}
