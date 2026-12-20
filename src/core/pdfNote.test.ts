import { describe, expect, it } from 'vitest';
import { AnnotationEditorType, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { standInCorners, writePdfNotes } from './pdfNote';

// a pdf with one page and a note another app left on it, whose words are there a second time with formatting
function samplePdf(): Uint8Array {
  const parts = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R 5 0 R] >>',
    '<< /Type /Annot /Subtype /Text /Rect [400 600 420 620] /Contents (Theirs \\( /RC \\)) /T (Ana) /Name /Comment /C [0 0 1] /RC (<body><p>Theirs</p></body>) /Popup 5 0 R >>',
    '<< /Type /Annot /Subtype /Popup /Rect [430 500 600 620] /Parent 4 0 R >>',
  ];
  let text = '%PDF-1.7\n';
  const starts = parts.map((part, index) => {
    const at = text.length;
    text += `${index + 1} 0 obj\n${part}\nendobj\n`;
    return `${String(at).padStart(10, '0')} 00000 n \n`;
  });
  const table = text.length;
  text += `xref\n0 6\n0000000000 65535 f \n${starts.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return Uint8Array.from(text, (char) => char.charCodeAt(0));
}

type Read = {
  id: string;
  subtype: string;
  contentsObj: { str: string };
  rect: number[];
  color: number[] | null;
};

async function open(bytes: Uint8Array) {
  const task = getDocument({ data: bytes.slice(), useSystemFonts: true });
  const pdf = await task.promise;
  const read = async () => (await (await pdf.getPage(1)).getAnnotations()) as unknown as Read[];
  return { pdf, read, close: () => task.destroy() };
}

describe('sticky notes in a pdf', () => {
  it('writes a new note as one, beside a real highlight, for any app to read', async () => {
    const before = samplePdf();
    const first = await open(before);
    const store = first.pdf.annotationStorage;
    const page = { pageIndex: 0, rotation: 0 };
    store.setValue('pdfjs_internal_editor_1', {
      ...page,
      annotationType: AnnotationEditorType.HIGHLIGHT,
      rect: [72, 690, 200, 710],
      quadPoints: [72, 710, 200, 710, 72, 690, 200, 690],
      popup: { contents: 'On the highlight', rect: [0, 0, 10, 10] },
    });
    store.setValue('pdfjs_internal_editor_2', {
      ...page,
      annotationType: AnnotationEditorType.HIGHLIGHT,
      rect: [100, 480, 120, 500],
      quadPoints: standInCorners(),
      popup: { contents: 'Ask Zoë (soon)\nПривет', rect: [120, 400, 300, 500] },
    });
    const saved = await first.pdf.saveDocument();
    const out = writePdfNotes(saved, before.length, [255, 216, 77]);
    await first.close();
    expect(out.length).toBe(saved.length);
    expect(out.subarray(0, before.length)).toEqual(before);

    const again = await open(out);
    const all = await again.read();
    await again.close();
    expect(all.filter((item) => item.subtype === 'Highlight').map((item) => item.contentsObj.str)).toEqual([
      'On the highlight',
    ]);
    const note = all.find((item) => item.contentsObj.str.startsWith('Ask'))!;
    expect(note).toMatchObject({ subtype: 'Text', contentsObj: { str: 'Ask Zoë (soon)\nПривет' } });
    expect([...note.color!]).toEqual([255, 216, 77]);
    expect([note.rect[0], note.rect[3]]).toEqual([100, 500]);
    expect(JSON.stringify(all)).not.toContain('90210');
  });

  it('changes a note another app made, without the old words staying in it', async () => {
    const before = samplePdf();
    const first = await open(before);
    const [theirs] = await first.read();
    first.pdf.annotationStorage.setValue('pdfjs_internal_editor_1', {
      annotationType: AnnotationEditorType.STAMP,
      pageIndex: 0,
      id: theirs!.id,
      popupRef: '5R',
      rect: [300, 600, 320, 620],
      popup: { contents: 'Ours /RC (now)', rect: [330, 500, 500, 620] },
    });
    const saved = await first.pdf.saveDocument();
    await first.close();
    const text = (bytes: Uint8Array) => String.fromCharCode(...bytes.subarray(before.length));
    expect(text(saved)).toContain('/RC (<body>');
    const out = writePdfNotes(saved, before.length, [0, 0, 0], [theirs!.id, '99R']);
    expect(text(out)).not.toContain('/RC (<body>');
    expect(text(out)).toContain('/Contents (Ours /RC');

    const again = await open(out);
    const all = await again.read();
    await again.close();
    const note = all.find((item) => item.id === theirs!.id)!;
    expect(note).toMatchObject({ subtype: 'Text', contentsObj: { str: 'Ours /RC (now)' } });
    expect(note.rect[0]).toBe(300);
    expect([...note.color!]).toEqual([0, 0, 255]);
    expect(note).not.toHaveProperty('richText');
  });
});
