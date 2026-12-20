import { describe, expect, it } from 'vitest';
import { markdownToDoc } from './markdown/parse';
import { pdfTextToMarkdown } from './pdfText';
import type { PdfMark, PdfTextItem } from './pdfText';

// a line of text at a height on the page, in pieces as pdfs give them
const line = (y: number, text: string, size = 10, x = 72, look: Partial<PdfTextItem> = {}): PdfTextItem[] => {
  const words = text.split(' ');
  let at = x;
  return words.map((word) => {
    const item = { text: word, x: at, y, width: word.length * size * 0.5, height: size, ...look };
    at += item.width + size * 0.3;
    return item;
  });
};
const bullet = (y: number, x: number): PdfMark => ({ x, y: y + 3, width: 3, height: 3, outline: false });
const LONG = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen';

describe('pdf import', () => {
  it('finds headings, paragraphs, lists and words broken across lines', () => {
    const page = [
      ...line(760, 'Field notes', 24),
      ...line(720, 'The first day we walked along the river and the light was soft and long into the even-'),
      ...line(708, 'ing, with herons standing in the shallows.'),
      ...line(680, 'Packing', 14),
      ...line(660, '• Boots'),
      ...line(648, '• A map'),
      ...line(620, 'Back at camp the fire took a while.'),
    ];
    expect(pdfTextToMarkdown([page])).toBe(
      [
        '# Field notes',
        'The first day we walked along the river and the light was soft and long into the evening, with herons standing in the shallows.',
        '## Packing',
        '- Boots\n- A map',
        'Back at camp the fire took a while.',
      ].join('\n\n') + '\n',
    );
  });

  it('keeps paragraphs apart when only a short line or an indent says where one ends', () => {
    const close = [
      ...line(700, `${LONG} and`),
      ...line(688, 'then it stops here.'),
      ...line(676, 'Another one starts right under it.'),
    ];
    expect(pdfTextToMarkdown([close])).toBe(
      `${LONG} and then it stops here.\n\nAnother one starts right under it.\n`,
    );
    const book = [
      ...line(700, `${LONG} one two`),
      ...line(688, `${LONG} three four.`),
      ...line(676, `Indented ${LONG}`, 10, 90),
      ...line(664, `${LONG} five six`),
    ];
    expect(pdfTextToMarkdown([book]).split('\n\n')).toEqual([
      `${LONG} one two ${LONG} three four.`,
      `Indented ${LONG} ${LONG} five six\n`,
    ]);
  });

  it('nests a list by how far in it starts, with bullets that are drawn rather than written', () => {
    const page = [
      ...line(700, 'Boots', 10, 90),
      ...line(686, `${LONG} to`, 10, 108),
      ...line(672, 'the end', 10, 108),
      ...line(658, 'Wax', 10, 108),
      ...line(644, 'A map', 10, 90),
      ...line(630, 'Drawn in pencil, not to scale', 10, 72),
    ];
    const marks = [bullet(700, 82), bullet(686, 100), bullet(658, 100), bullet(644, 82)];
    expect(pdfTextToMarkdown([page], [marks])).toBe(
      `- Boots\n  - ${LONG} to the end\n  - Wax\n- A map\n\nDrawn in pencil, not to scale\n`,
    );
  });

  it('reads boxes before a line as a checklist', () => {
    const page = [...line(700, 'Pay the rent', 10, 90), ...line(684, 'Call home', 10, 90)];
    const box = (y: number): PdfMark => ({ x: 78, y: y + 3, width: 9, height: 9, outline: true });
    const tick: PdfMark = { x: 78, y: 687, width: 5, height: 3, outline: false };
    expect(pdfTextToMarkdown([page], [[box(700), box(684), tick]])).toBe(
      '- [ ] Pay the rent\n- [x] Call home\n',
    );
  });

  it('keeps a subheading out of the list above it and separate lists apart', () => {
    const page = [
      ...line(700, '1. Wake up', 10, 82),
      ...line(688, '2. Leave', 10, 82),
      ...line(676, 'When it rains', 10, 72, { bold: true }),
      ...line(664, '1. Stay in', 10, 82),
      ...line(652, '2. Read', 10, 82),
      ...line(640, '1. Another list', 10, 82),
    ];
    const markdown = pdfTextToMarkdown([page]);
    expect(markdown).toBe(
      '1. Wake up\n2. Leave\n\n**When it rains**\n\n1. Stay in\n2. Read\n1) Another list\n',
    );
    const lists = markdownToDoc(markdown).content!.filter((node) => node.type === 'orderedList');
    expect(lists.map((list) => list.content!.length)).toEqual([2, 2, 1]);
  });

  it('writes numbered headings and paragraphs without a stray backslash showing', () => {
    const page = [
      ...line(720, '1. Getting ready', 14),
      ...line(700, 'Pack early.'),
      ...line(680, '3. On the day', 10, 72, { bold: true }),
      ...line(660, 'Leave early.'),
    ];
    const markdown = pdfTextToMarkdown([page]);
    expect(markdown).toBe('## 1. Getting ready\n\nPack early.\n\n### 3. On the day\n\nLeave early.\n');
    expect(markdownToDoc('1984\\. A year').content![0]!.content![0]!.text).toBe('1984. A year');
  });

  it('keeps code as it was, its lines and indents, with the shadow behind each word left out', () => {
    const letter = 5.5;
    const code = (y: number, column: number, text: string): PdfTextItem => ({
      text,
      x: 80 + column * letter,
      y,
      width: text.length * letter,
      height: 10,
      mono: true,
    });
    const page = [
      ...line(720, 'Run this:'),
      // a browser draws the shadow of each word first, and pdf.js joins it to the word before
      code(699.3, 0, 'function'),
      code(700, 0, 'function greet'),
      code(700, 9, 'greet(name) {'),
      code(700, 14, '(name) {'),
      code(688, 2, 'if'),
      code(688, 2, 'if (!name) {'),
      code(688, 5, '(!name) {'),
      code(676, 4, "return 'x`y';"),
      code(664, 2, '}'),
      code(640, 2, 'return 2;'),
      code(628, 0, '}'),
      ...line(600, 'Then it is done.'),
    ];
    expect(pdfTextToMarkdown([page])).toBe(
      [
        'Run this:',
        "```\nfunction greet(name) {\n  if (!name) {\n    return 'x`y';\n  }\n\n  return 2;\n}\n```",
        'Then it is done.\n',
      ].join('\n\n'),
    );
  });

  it('keeps bold, italic and code words in a sentence', () => {
    const page = [
      ...line(700, 'Use', 10),
      ...line(700, 'npm install', 10, 92, { mono: true }),
      ...line(700, 'and', 10, 155),
      ...line(700, 'be careful', 10, 175, { bold: true }),
      ...line(700, 'or', 10, 231),
      ...line(700, 'not', 10, 246, { italic: true }),
    ];
    expect(pdfTextToMarkdown([page])).toBe('Use `npm install` and **be careful** or *not*\n');
  });

  it('leaves out page numbers and what repeats at the top of every page', () => {
    const pages = [1, 2, 3].map((number) => [
      ...line(780, 'Annual report 2026', 8),
      ...line(700, `Section ${number} has its own words.`),
      ...line(40, String(number), 8),
    ]);
    expect(pdfTextToMarkdown(pages)).toBe(
      'Section 1 has its own words.\n\nSection 2 has its own words.\n\nSection 3 has its own words.\n',
    );
  });
});
