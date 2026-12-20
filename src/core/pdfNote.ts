// sticky notes in a pdf, an icon on the page that opens to what is written. pdf.js reads them and changes the ones a
// file has, but has no way of writing a new one. so it is asked for a highlight standing in for the note, with
// numbers no highlight has in place of its corners, and that highlight is made a note in the bytes it saves. each
// replacement is as long as what was there, since a pdf keeps a table of where its parts begin

// long enough for a note's icon and colour to be written over it
const CORNERS = 24;
const MARK = -90210;

export const standInCorners = (): number[] => new Array<number>(CORNERS).fill(MARK);

const CORNERS_TEXT = `/QuadPoints [${standInCorners().join(' ')}]`;
const HIGHLIGHT = '/Subtype /Highlight';

// where the entry of this name starts in the dictionary that begins at a place, not what is inside its values
function entryAt(text: string, from: number, name: string): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const char = text[i];
    if (char === '(') {
      // words in brackets, which can hold brackets of their own, and anything after a backslash
      for (let open = 0; i < text.length; i++) {
        if (text[i] === '\\') i++;
        else if (text[i] === '(') open++;
        else if (text[i] === ')' && --open === 0) break;
      }
    } else if (char === '<' && text[i + 1] === '<') {
      depth++;
      i++;
    } else if (char === '>' && text[i + 1] === '>') {
      if (--depth === 0) return -1;
      i++;
    } else if (depth === 1 && char === '/' && text.startsWith(`${name} `, i)) return i;
  }
  return -1;
}

// the pdf as pdf.js saved it, with its stand-ins made notes. start is how long the pdf was before, as only what was
// added after that is looked at, and rewritten names the notes of the file whose words changed, as pdf.js does: they
// can carry the same words a second time with their formatting, which other apps show first, so that goes
export function writePdfNotes(
  saved: Uint8Array,
  start: number,
  color: readonly [number, number, number],
  rewritten: string[] = [],
): Uint8Array {
  let text = '';
  const added = saved.subarray(start);
  for (let i = 0; i < added.length; i += 8192) text += String.fromCharCode(...added.subarray(i, i + 8192));
  const out = saved.slice();
  const put = (at: number, words: string, length: number) => {
    for (let i = 0; i < length; i++) out[start + at + i] = i < words.length ? words.charCodeAt(i) : 32;
  };
  const look = `/Name /Note /C [${color.map((part) => Number((part / 255).toFixed(4))).join(' ')}]`;
  for (let at = text.indexOf(CORNERS_TEXT); at >= 0; at = text.indexOf(CORNERS_TEXT, at + 1)) {
    const kind = text.lastIndexOf(HIGHLIGHT, at);
    if (kind < 0) continue;
    put(kind, '/Subtype /Text', HIGHLIGHT.length);
    put(at, look, CORNERS_TEXT.length);
  }
  for (const id of rewritten) {
    const [, number, generation] = /^(\d+)R(\d*)$/.exec(id) ?? [];
    if (!number) continue;
    const head = `\n${number} ${generation || 0} obj\n`;
    const at = `\n${text}`.lastIndexOf(head);
    const rich = at < 0 ? -1 : entryAt(text, at, '/RC');
    // a name nothing knows is passed over, and taking the entry out would move what comes after it
    if (rich >= 0) put(rich, '/Rc', 3);
  }
  return out;
}
