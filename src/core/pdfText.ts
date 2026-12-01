// the words of a pdf as markdown, from where each piece of text sits on its page. lines are put back together
// from their pieces, a gap between lines starts a paragraph, bigger text is a heading, a line starting with a
// bullet is a list item, and what repeats at the top or bottom of every page, such as a running title or a page
// number, is left out

export interface PdfTextItem {
  text: string;
  // where the piece starts, from the page's left and bottom, as pdf measures
  x: number;
  y: number;
  width: number;
  // the text's size
  height: number;
}

interface Line {
  text: string;
  y: number;
  size: number;
}

const BULLET = /^[•●▪◦‣∙·\-–*]\s+/;
const NUMBERED = /^\d{1,3}[.)]\s+/;

function escapeText(text: string): string {
  return text.replace(/([\\`*_[\]<>])/g, '\\$1').replace(/^(#{1,6}\s|>\s|\d+\.\s)/, '\\$1');
}

function linesOf(items: PdfTextItem[]): Line[] {
  const sorted = items
    .filter((item) => item.text.trim() !== '' && item.height > 0)
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Array<{ y: number; size: number; items: PdfTextItem[] }> = [];
  for (const item of sorted) {
    const line = lines.find(
      (candidate) => Math.abs(candidate.y - item.y) <= Math.max(candidate.size, item.height) * 0.5,
    );
    if (line) {
      line.items.push(item);
      line.size = Math.max(line.size, item.height);
    } else lines.push({ y: item.y, size: item.height, items: [item] });
  }
  return lines
    .sort((a, b) => b.y - a.y)
    .map((line) => {
      const pieces = line.items.sort((a, b) => a.x - b.x);
      let text = '';
      let end = -Infinity;
      for (const piece of pieces) {
        // a space where pieces of a line are apart, pdfs often leave them out
        const gap = piece.x - end;
        if (text && gap > piece.height * 0.15 && !/\s$/.test(text) && !/^\s/.test(piece.text)) text += ' ';
        text += piece.text;
        end = piece.x + piece.width;
      }
      return { text: text.replace(/\s+/g, ' ').trim(), y: line.y, size: line.size };
    })
    .filter((line) => line.text);
}

// the size most of the words are in
function bodySize(lines: Line[]): number {
  const counts = new Map<number, number>();
  for (const line of lines) {
    const size = Math.round(line.size * 2) / 2;
    counts.set(size, (counts.get(size) ?? 0) + line.text.length);
  }
  let best = 0;
  let most = -1;
  for (const [size, count] of counts)
    if (count > most) {
      best = size;
      most = count;
    }
  return best || 10;
}

const headingMark = (size: number, body: number) => {
  const ratio = size / body;
  if (ratio >= 1.6) return '# ';
  if (ratio >= 1.3) return '## ';
  if (ratio >= 1.12) return '### ';
  return '';
};

export function pdfTextToMarkdown(pages: PdfTextItem[][]): string {
  const pageLines = pages.map(linesOf);
  // what stands at the very top or bottom of most pages is a running header, footer or page number
  const edgeKey = (text: string) => text.replace(/\d+/g, '#').toLowerCase();
  const repeated = new Set<string>();
  if (pageLines.length >= 3) {
    const counts = new Map<string, number>();
    for (const lines of pageLines) {
      const edges = new Set([lines[0], lines.at(-1)].filter(Boolean).map((line) => edgeKey(line!.text)));
      for (const key of edges) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const [key, count] of counts) if (count >= Math.max(3, pageLines.length * 0.6)) repeated.add(key);
  }
  const all = pageLines.flat();
  const body = bodySize(all);

  const blocks: string[] = [];
  let paragraph = '';
  const flush = () => {
    if (paragraph.trim()) blocks.push(paragraph.trim());
    paragraph = '';
  };
  for (const lines of pageLines) {
    let previous: Line | null = null;
    lines.forEach((line, index) => {
      const atEdge = index === 0 || index === lines.length - 1;
      if (
        atEdge &&
        (repeated.has(edgeKey(line.text)) || /^(page\s*)?\d{1,4}(\s*(of|\/)\s*\d{1,4})?$/i.test(line.text))
      )
        return;
      const heading = line.text.length <= 120 ? headingMark(line.size, body) : '';
      const gap = previous ? previous.y - line.y : 0;
      const apart = previous !== null && gap > Math.max(previous.size, line.size) * 1.6;
      const sizeChanged = previous !== null && Math.abs(previous.size - line.size) > body * 0.1;
      if (heading) {
        // a heading over two lines is one heading
        if (
          previous &&
          blocks.length &&
          paragraph === '' &&
          !apart &&
          blocks.at(-1)!.startsWith(heading) &&
          !sizeChanged
        ) {
          blocks[blocks.length - 1] += ` ${escapeText(line.text)}`;
        } else {
          flush();
          blocks.push(heading + escapeText(line.text));
        }
      } else if (BULLET.test(line.text) || NUMBERED.test(line.text)) {
        flush();
        const numbered = NUMBERED.exec(line.text);
        paragraph = numbered
          ? `${numbered[0].trim().replace(')', '.')} ${escapeText(line.text.slice(numbered[0].length))}`
          : `- ${escapeText(line.text.replace(BULLET, ''))}`;
      } else {
        if (apart || sizeChanged || (previous && headingMark(previous.size, body))) flush();
        const text = escapeText(line.text);
        // a word broken across lines with a hyphen is put back together
        if (/[\p{L}]-$/u.test(paragraph) && /^\p{Ll}/u.test(line.text))
          paragraph = paragraph.slice(0, -1) + text;
        else paragraph = paragraph ? `${paragraph} ${text}` : text;
      }
      previous = line;
    });
    // a page's last paragraph may go on onto the next page, unless it ended a sentence
    if (!/[\p{L},;-]$/u.test(paragraph)) flush();
  }
  flush();
  // items of a list one after another are one list
  const item = /^(- |\d+\. )/;
  return (
    blocks
      .map((block, index) =>
        index === 0 ? block : `${item.test(block) && item.test(blocks[index - 1]!) ? '\n' : '\n\n'}${block}`,
      )
      .join('') + (blocks.length ? '\n' : '')
  );
}
