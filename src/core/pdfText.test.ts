import { describe, expect, it } from 'vitest';
import { pdfTextToMarkdown } from './pdfText';
import type { PdfTextItem } from './pdfText';

// a line of text at a height on the page, in pieces as pdfs give them
const line = (y: number, text: string, size = 10, x = 72): PdfTextItem[] => {
  const words = text.split(' ');
  let at = x;
  return words.map((word) => {
    const item = { text: word, x: at, y, width: word.length * size * 0.5, height: size };
    at += item.width + size * 0.3;
    return item;
  });
};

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
