// the words of a pdf as markdown, from where each piece of text sits on its page. lines are put back together
// from their pieces, and what they are is read from how they look: bigger text is a heading, text in a fixed
// width font is code, a line behind a bullet or a number is a list item, nested by how far in it starts, and a
// line ended before it was full ends a paragraph. what repeats at the top or bottom of every page, such as a
// running title or a page number, is left out
import { LETTERS_COMMENT } from './markdown/serialize';

export interface PdfTextItem {
  text: string;
  // where the piece starts, from the page's left and bottom, as pdf measures
  x: number;
  y: number;
  width: number;
  // the text's size
  height: number;
  // how its font looks, as far as the pdf says
  mono?: boolean;
  bold?: boolean;
  italic?: boolean;
}

// a small shape drawn on a page, by its middle. browsers draw the bullets and boxes of a list rather than
// writing them
export interface PdfMark {
  x: number;
  y: number;
  width: number;
  height: number;
  // only its outline, the way an empty box is drawn
  outline: boolean;
}

interface Look {
  mono: boolean;
  bold: boolean;
  italic: boolean;
}
interface Run extends Look {
  text: string;
}

interface Line {
  text: string;
  runs: Run[];
  left: number;
  right: number;
  y: number;
  size: number;
  mono: boolean;
  bold: boolean;
  // how wide a letter is on average
  letter: number;
  // a bullet or a box was drawn before it, and where
  mark: { x: number; box: string | null } | null;
}

const PLAIN: Look = { mono: false, bold: false, italic: false };
// word writes its bullets as letters of a symbol font, which come out in unicode's private area
const BULLET = /^(?:[•●○▪■◦‣∙·⁃\-–*\uf0b7\uf0a7\uf0d8\uf076]|o(?=\s))\s+/;
const BOX = /^([☐☑☒])\s*/;
const NUMBERED = /^(\d{1,3})[.)]\s+/;
const LETTERED = /^([a-z]|[ivx]{2,5})[.)]\s+/;
const PAGE_NUMBER = /^(page\s*)?\d{1,4}(\s*(of|\/)\s*\d{1,4})?$/i;
const CJK = /[\u2e80-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;

function escapeText(text: string): string {
  return text.replace(/([\\`*_[\]<>])/g, '\\$1');
}

// what a line starts with is only text here, never a heading, a quote or a list of its own
function escapeStart(text: string): string {
  return text.replace(/^(#{1,6}\s|[+-]\s)/, '\\$1').replace(/^(\d{1,9})([.)])(?=\s)/, '$1\\$2');
}

const sameLook = (a: Look, b: Look) => a.mono === b.mono && a.bold === b.bold && a.italic === b.italic;

function addRun(runs: Run[], text: string, look: Look): void {
  const last = runs.at(-1);
  if (!text) return;
  // a space between words of one look belongs to them
  if (last && (sameLook(last, look) || !text.trim())) last.text += text;
  else runs.push({ text, mono: look.mono, bold: look.bold, italic: look.italic });
}

function inline(runs: Run[], heading = false): string {
  let out = '';
  runs.forEach((run, index) => {
    const [, before, words, after] = /^(\s*)([^]*?)(\s*)$/.exec(run.text)!;
    if (!words) {
      out += run.text;
      return;
    }
    let text = escapeText(words);
    if (run.mono) {
      const ticks = '`'.repeat(words.includes('`') ? 2 : 1);
      text = words.includes('`') ? `${ticks} ${words} ${ticks}` : `${ticks}${words}${ticks}`;
    } else {
      // marks only close after a letter when nothing follows at once
      const next = after || runs[index + 1]?.text || '';
      const closes = !/^[\p{L}\p{N}]/u.test(next) || /[\p{L}\p{N}]$/u.test(words);
      if (closes && run.bold && !heading) text = `**${text}**`;
      if (closes && run.italic) text = `*${text}*`;
    }
    out += before! + text + after!;
  });
  return out;
}

// text drawn twice, as a shadow or to look bolder, lies over itself. what is left of a piece once the end of
// the line so far, which it repeats, is taken off
function unseen(line: string, piece: string): string {
  for (let length = Math.min(line.length, piece.length); length > 0; length--)
    if (line.endsWith(piece.slice(0, length))) return piece.slice(length);
  return line.includes(piece.trim()) ? '' : piece;
}

function commonest(counts: Map<number, number>): number {
  let best = 0;
  let most = -1;
  for (const [value, count] of counts)
    if (count > most) {
      best = value;
      most = count;
    }
  return best;
}

// what is drawn right before a line: a bullet, or a box with a tick in it when it is done
function markBefore(marks: PdfMark[], left: number, y: number, size: number): Line['mark'] {
  const near = marks.filter(
    (shape) =>
      shape.x < left && left - shape.x < size * 3 && Math.abs(shape.y - (y + size * 0.3)) < size * 0.4,
  );
  const square = (shape: PdfMark, least: number, most: number) =>
    shape.width > size * least &&
    shape.width < size * most &&
    shape.height > shape.width * 0.7 &&
    shape.height < shape.width * 1.4;
  const box = near.find((shape) => square(shape, 0.7, 1.4));
  if (box) {
    const ticked = near.some(
      (shape) => shape.width < box.width * 0.85 && Math.abs(shape.x - box.x) < box.width / 2,
    );
    const empty = near.some((shape) => shape.outline && Math.abs(shape.width - box.width) < size * 0.2);
    return ticked || empty ? { x: box.x, box: ticked ? '[x] ' : '[ ] ' } : null;
  }
  const bullet = near.find((shape) => square(shape, 0.15, 0.7));
  return bullet ? { x: bullet.x, box: null } : null;
}

function linesOf(items: PdfTextItem[], marks: PdfMark[]): Line[] {
  const sorted = items
    .filter((item) => item.text.trim() !== '' && item.height > 0)
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Array<{ y: number; size: number; items: PdfTextItem[] }> = [];
  for (const item of sorted) {
    const row = rows.find(
      (candidate) => Math.abs(candidate.y - item.y) <= Math.max(candidate.size, item.height) * 0.5,
    );
    if (row) {
      row.items.push(item);
      row.size = Math.max(row.size, item.height);
    } else rows.push({ y: item.y, size: item.height, items: [item] });
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((row): Line => {
      const pieces = row.items.sort((a, b) => a.x - b.x || a.width - b.width);
      const runs: Run[] = [];
      const sizes = new Map<number, number>();
      const mono = pieces.every((piece) => piece.mono === true);
      let text = '';
      let end = -Infinity;
      for (const piece of pieces) {
        const look = { mono: !!piece.mono, bold: !!piece.bold, italic: !!piece.italic };
        const letter = piece.width / piece.text.length;
        let words = mono ? piece.text : piece.text.replace(/\s+/g, ' ');
        if (piece.x < end - piece.height * 0.2) words = unseen(text, words);
        else if (text) {
          // a space where pieces of a line are apart, pdfs often leave them out. code keeps as many as fit
          const gap = piece.x - end;
          // the room around a word in a box of its own, such as code in brackets, is not a space
          const boxed = gap < piece.height * 0.7 && (/[([{]$/.test(text) || /^[)\]}.,;:!?]/.test(words));
          const spaces = mono ? Math.round(gap / letter) : gap > piece.height * 0.15 && !boxed ? 1 : 0;
          if (spaces > 0 && (mono || (!/\s$/.test(text) && !/^\s/.test(words)))) {
            text += ' '.repeat(spaces);
            // a space before words in another look is outside of them
            addRun(runs, ' '.repeat(spaces), runs.at(-1) ?? PLAIN);
          }
        }
        text += words;
        addRun(runs, words, look);
        const size = Math.round(piece.height * 2) / 2;
        sizes.set(size, (sizes.get(size) ?? 0) + words.length);
        end = Math.max(end, piece.x + piece.width);
      }
      const left = pieces[0]!.x;
      const size = commonest(sizes) || row.size;
      return {
        text: mono ? text.trimEnd() : text.trim(),
        runs,
        left,
        right: end,
        y: row.y,
        size,
        mono,
        bold: runs.every((run) => run.bold || !run.text.trim()),
        letter: (end - left) / Math.max(1, text.length),
        mark: markBefore(marks, left, row.y, size),
      };
    })
    .filter((line) => line.text.trim());
}

// the size most of the words are in
function bodySize(lines: Line[]): number {
  const counts = new Map<number, number>();
  for (const line of lines) {
    const size = Math.round(line.size * 2) / 2;
    counts.set(size, (counts.get(size) ?? 0) + line.text.length);
  }
  return commonest(counts) || 10;
}

const headingMark = (size: number, body: number) => {
  const ratio = size / body;
  if (ratio >= 1.6) return '# ';
  if (ratio >= 1.3) return '## ';
  if (ratio >= 1.12) return '### ';
  return '';
};

// where a list is up to: how far in its items' words start, and what its next number would be
interface Level {
  words: number;
  marker: number;
  kind: 'bullet' | 'number' | 'letter';
  number: number;
  // how far in what belongs to its item goes in markdown
  indent: string;
  // a list right after another of its kind has the other marker, or markdown would read them as one
  other: boolean;
}

interface Marker {
  kind: Level['kind'];
  number: number;
  text: string;
  box: string | null;
  // how many of the line's characters it takes
  length: number;
  // where the words after it start
  words: number;
  left: number;
}

// how wide a list's marker is, in letters of its size. pdfs give it as one piece with the words after it
const markerWidth = (marker: string, size: number) =>
  [...marker].reduce((sum, char) => sum + (/[\s.)]/.test(char) ? 0.26 : 0.55), 0) * size;

function markerOf(line: Line, lists: Level[]): Marker | null {
  const found = (kind: Marker['kind'], number: number, match: string, box: string | null = null): Marker => ({
    kind,
    number,
    text: match,
    box,
    length: match.length,
    words: line.left + markerWidth(match, line.size),
    left: line.left,
  });
  if (line.mark) return { ...found('bullet', 0, '', line.mark.box), words: line.left, left: line.mark.x };
  const box = BOX.exec(line.text);
  if (box) return found('bullet', 0, box[0], box[1] === '☐' ? '[ ] ' : '[x] ');
  const bullet = BULLET.exec(line.text);
  // word's second bullet is the letter o, which only is one inside a list
  if (bullet && (line.text[0] !== 'o' || lists.length)) return found('bullet', 0, bullet[0]);
  const numbered = NUMBERED.exec(line.text);
  if (numbered) return found('number', Number(numbered[1]), numbered[0]);
  const lettered = LETTERED.exec(line.text);
  const open = lists.at(-1);
  if (lettered && open) {
    const at = lettered[1]!.length === 1 ? lettered[1]!.charCodeAt(0) - 96 : 0;
    const inside = line.left > open.marker + line.size * 0.8;
    if (inside && (at === 1 || lettered[1] === 'i'))
      return found(lettered[1] === 'i' ? 'number' : 'letter', 1, lettered[0]);
    const same = lists.find((level) => Math.abs(level.marker - line.left) < line.size * 0.8);
    if (same?.kind === 'letter' && at === same.number) return found('letter', at, lettered[0]);
    // roman numbers count on from the i. they started with
    if (same?.kind === 'number' && /^[ivx]+$/.test(lettered[1]!))
      return found('number', same.number, lettered[0]);
  }
  return null;
}

// the words of a line without the marker it starts with
function withoutStart(runs: Run[], length: number): Run[] {
  const rest: Run[] = [];
  let left = length;
  for (const run of runs) {
    const text = left > 0 ? run.text.slice(left) : run.text;
    left -= Math.min(left, run.text.length);
    if (text) rest.push({ ...run, text: rest.length ? text : text.trimStart() });
  }
  return rest;
}

export function pdfTextToMarkdown(pages: PdfTextItem[][], marks: PdfMark[][] = []): string {
  const pageLines = pages.map((items, page) => linesOf(items, marks[page] ?? []));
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
  const kept = pageLines.map((lines) =>
    lines.filter((line, index) => {
      const atEdge = index === 0 || index === lines.length - 1;
      return !atEdge || !(repeated.has(edgeKey(line.text)) || PAGE_NUMBER.test(line.text));
    }),
  );
  const all = kept.flat();
  const count = (lines: Line[]) => lines.reduce((sum, line) => sum + line.text.length, 0);
  // a text typed in one fixed width font all through has no code to tell apart, one in bold no bold words
  const typed = count(all.filter((line) => line.mono)) > count(all) * 0.95;
  const heavy = count(all.filter((line) => line.bold)) > count(all) * 0.6;
  for (const line of all) {
    if (typed) line.mono = false;
    if (heavy) line.bold = false;
    if (typed || heavy)
      line.runs = line.runs.reduce<Run[]>((runs, run) => {
        addRun(runs, run.text, { mono: run.mono && !typed, bold: run.bold && !heavy, italic: run.italic });
        return runs;
      }, []);
  }
  const prose = all.filter((line) => !line.mono);
  const body = bodySize(prose.length ? prose : all);

  // how far lines starting where this one does go to the right
  const reaches = new Map<number, number>();
  const reach = (line: Line) => {
    const key = Math.round(line.left);
    if (!reaches.has(key))
      reaches.set(
        key,
        Math.max(...prose.filter((other) => other.left <= line.left + 3).map((other) => other.right), 0),
      );
    return reaches.get(key)!;
  };
  // whether a line went on until the next one's first word had no room
  const full = (line: Line, next: Line) => {
    const word = CJK.test(next.text[0]!) ? next.text[0]! : next.text.split(' ')[0]!;
    return line.right + (word.length + 0.5) * next.letter > reach(line) - line.size * 0.4;
  };
  const alike = (a: Line, b: Line) => Math.abs(a.size - b.size) <= body * 0.1;
  // the space from one line of a paragraph to the next, as many times the text's size
  const pitches: number[] = [];
  const steps: number[] = [];
  // where paragraphs start when their first line is set in a little, which a paragraph after a list does too
  const indents = new Set<number>();
  for (const lines of kept)
    lines.forEach((line, index) => {
      const next = lines[index + 1];
      if (!next || line.mono || next.mono || !alike(line, next)) return;
      const step = (line.y - next.y) / line.size;
      if (step <= 0 || step > 4) return;
      steps.push(step);
      if (!full(line, next)) return;
      const inwards = line.left - next.left;
      if (Math.abs(inwards) < 1) pitches.push(step);
      else if (inwards > line.size * 0.8 && inwards < line.size * 4 && !markerOf(line, []))
        indents.add(Math.round(line.left));
    });
  const middle = (values: number[], at: number) =>
    values.sort((a, b) => a - b)[Math.floor(values.length * at)];
  const pitch = middle(pitches, 0.5) ?? Math.min(1.6, middle(steps, 0.1) ?? 1.4);

  const startsParagraph = (previous: Line, line: Line, first: Line, newPage: boolean): boolean => {
    if (!alike(previous, line)) return true;
    if (!newPage && previous.y - line.y > (pitch + 0.2) * line.size) return true;
    const goesOn = /^[\p{Ll},;)\]]/u.test(line.text) && !/[.!?:…]$/.test(previous.text);
    // the next word would have fit, so the line was ended on purpose
    if (!full(previous, line)) return !goesOn;
    if (newPage) return !goesOn && /[.!?:…]["”’)]?$/.test(previous.text);
    // a first line set in a little, the way books and papers start a paragraph
    const inwards = line.left - (previous === first ? Math.min(previous.left, line.left) : previous.left);
    return previous !== first && inwards > line.size * 0.8 && inwards < line.size * 4;
  };

  interface Block {
    text: string;
    // a line of a list, which stays next to the one before
    item: boolean;
  }
  const blocks: Block[] = [];
  const lists: Level[] = [];
  let paragraph: { runs: Run[]; first: Line; prefix: string; item: boolean } | null = null;
  let code: { lines: Line[]; pageStarts: Set<Line>; indent: string } | null = null;
  let heading: { mark: string; runs: Run[] } | null = null;
  const inItem = () => lists.at(-1)?.indent ?? '';

  const flush = () => {
    if (paragraph) {
      const text = inline(paragraph.runs).trim();
      if (text || paragraph.item)
        blocks.push({
          text: paragraph.prefix + (paragraph.item ? text : escapeStart(text)),
          item: paragraph.item,
        });
    }
    if (heading) blocks.push({ text: heading.mark + inline(heading.runs, true).trim(), item: false });
    if (code) {
      const { lines, pageStarts, indent } = code;
      const from = Math.min(...lines.map((line) => line.left));
      const apart = lines.flatMap((line, index) => {
        const before = lines[index - 1];
        return before && !pageStarts.has(line) ? [before.y - line.y] : [];
      });
      const step = Math.min(...apart, Infinity);
      const text = lines.map((line, index) => {
        const before = lines[index - 1];
        const empty =
          before && !pageStarts.has(line) ? Math.min(3, Math.round((before.y - line.y) / step) - 1) : 0;
        return '\n'.repeat(empty) + ' '.repeat(Math.round((line.left - from) / line.letter)) + line.text;
      });
      const longest = Math.max(2, ...(text.join('\n').match(/`+/g) ?? []).map((ticks) => ticks.length));
      const fence = '`'.repeat(longest + 1);
      const body = [fence, ...text.join('\n').split('\n'), fence];
      blocks.push({ text: body.map((line) => (line ? indent + line : line)).join('\n'), item: false });
    }
    paragraph = null;
    heading = null;
    code = null;
  };

  // words added to the paragraph, a word broken across lines with a hyphen put back together
  const add = (line: Line, runs: Run[]) => {
    const last = paragraph!.runs.at(-1);
    if (last && /[\p{L}][-\u00ad\u2010]$/u.test(last.text) && /^\p{Ll}/u.test(line.text))
      last.text = last.text.slice(0, -1);
    else if (last && !(CJK.test(last.text.at(-1)!) && CJK.test(line.text[0]!)))
      addRun(paragraph!.runs, ' ', last);
    for (const run of runs) addRun(paragraph!.runs, run.text, run);
  };

  // the item a line further in belongs to. a line back at an outer item closes the lists inside it
  const settle = (line: Line) => {
    if (indents.has(Math.round(line.left))) lists.length = 0;
    while (lists.length && line.left < lists.at(-1)!.words - line.size * 0.8) lists.pop();
  };

  // 3. On the day, all in bold and not one of a list being counted, is a heading as big as the text
  const isSection = (line: Line, next: Line | undefined) => {
    const number = line.bold && line.text.length <= 80 ? NUMBERED.exec(line.text)?.[1] : undefined;
    if (number === undefined || (next?.bold && NUMBERED.test(next.text))) return false;
    const near = (level: Level) => Math.abs(level.marker - line.left) < line.size * 0.8;
    return !lists.some((level) => level.number === Number(number) && near(level));
  };

  let previous: Line | null = null;
  kept.forEach((lines) => {
    lines.forEach((line, index) => {
      const newPage = index === 0;
      const before = previous;
      previous = line;
      // the end of code in a sentence that went onto a line of its own
      const wrapped =
        paragraph !== null &&
        !newPage &&
        before!.runs.at(-1)?.mono === true &&
        before!.y - line.y <= (pitch + 0.2) * before!.size &&
        full(before!, line);
      if (line.mono && wrapped) return add(line, line.runs);
      if (line.mono) {
        if (!code) {
          flush();
          settle(line);
          code = { lines: [], pageStarts: new Set(), indent: inItem() };
        }
        if (newPage) code.pageStarts.add(line);
        code.lines.push(line);
        return;
      }
      if (code) flush();
      const mark =
        line.text.length <= 120 && line.mark === null
          ? headingMark(line.size, body) || (isSection(line, lines[index + 1]) ? '### ' : '')
          : '';
      if (mark) {
        // a heading over two lines is one heading
        const near = before && !newPage && alike(before, line) && before.y - line.y < line.size * 1.6;
        if (heading?.mark === mark && near) {
          addRun(heading.runs, ' ', heading.runs.at(-1)!);
          for (const run of line.runs) addRun(heading.runs, run.text, run);
        } else {
          flush();
          lists.length = 0;
          heading = { mark, runs: line.runs.map((run) => ({ ...run })) };
        }
        return;
      }
      if (heading) flush();

      const marker = markerOf(line, lists);
      if (marker) {
        flush();
        const near = line.size * 0.8;
        while (lists.length && marker.words < lists.at(-1)!.words - near) lists.pop();
        let level = lists.at(-1);
        let restarted = false;
        if (level && marker.words <= level.words + near) {
          // counting from the start again, or in another way, is another list
          restarted = level.kind === marker.kind && marker.kind !== 'bullet' && marker.number < level.number;
          if (restarted || level.kind !== marker.kind) {
            lists.pop();
            const outer = lists.at(-1);
            level = {
              ...level,
              kind: marker.kind,
              other: restarted && !level.other,
              indent: outer?.indent ?? '',
            };
            lists.push(level);
          }
        } else {
          level = {
            words: marker.words,
            marker: marker.left,
            kind: marker.kind,
            number: marker.number,
            indent: '',
            other: false,
          };
          lists.push(level);
        }
        const outside = lists.at(-2)?.indent ?? '';
        const fresh = level.indent === '' || restarted || level.number === marker.number;
        const text =
          marker.kind === 'bullet' ? `- ${marker.box ?? ''}` : `${marker.number}${level.other ? ')' : '.'} `;
        // letters are how the whole list counts, said once above it
        if (marker.kind === 'letter' && fresh && marker.number === 1)
          blocks.push({ text: outside + LETTERS_COMMENT, item: blocks.at(-1)?.item ?? false });
        level.indent = outside + ' '.repeat(marker.kind === 'bullet' ? 2 : text.length);
        level.number = marker.number + 1;
        paragraph = {
          runs: withoutStart(line.runs, marker.length),
          first: line,
          prefix: outside + text,
          item: true,
        };
        return;
      }

      const starts = !paragraph || !before || startsParagraph(before, line, paragraph.first, newPage);
      if (lists.length && paragraph) {
        const item = lists.at(-1)!;
        const inside = line.left >= item.words - line.size * 0.8;
        // a wrapped line that goes back under its item's bullet, rather than under its words
        const under = Math.abs(line.left - item.marker) < line.size * 0.5;
        if (!starts && (inside || under)) return add(line, line.runs);
      } else if (!starts) return add(line, line.runs);
      flush();
      settle(line);
      paragraph = { runs: line.runs.map((run) => ({ ...run })), first: line, prefix: inItem(), item: false };
    });
  });
  flush();
  return (
    blocks
      .map((block, index) =>
        index === 0 ? block.text : `${block.item && blocks[index - 1]!.item ? '\n' : '\n\n'}${block.text}`,
      )
      .join('') + (blocks.length ? '\n' : '')
  );
}
