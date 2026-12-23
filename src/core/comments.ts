// comments on words of a page. a comment is a mark on its words, so it moves, is copied and is deleted with
// them. in a file it is a span around the words with what it says beside it, which other apps show as the
// plain words
import type { DocMark, DocNode } from './model';

export interface Comment {
  id: string;
  // when it was written, in milliseconds
  time: number | null;
  body: DocNode[];
}

export function commentOf(mark: DocMark | undefined): Comment | null {
  if (mark?.type !== 'comment' || typeof mark.attrs?.id !== 'string') return null;
  return {
    id: mark.attrs.id,
    time: typeof mark.attrs.time === 'number' ? mark.attrs.time : null,
    body: Array.isArray(mark.attrs.body) ? (mark.attrs.body as DocNode[]) : [],
  };
}

export const commentMark = (comment: Comment): DocMark => ({ type: 'comment', attrs: { ...comment } });

export interface CommentThread {
  // the block the words are in, and the comments on exactly the same words of it
  block: DocNode;
  comments: Comment[];
}

// the comments on a page in the order of their words. one over several blocks is listed at the first
export function commentThreads(doc: DocNode): CommentThread[] {
  const threads: CommentThread[] = [];
  const seen = new Set<string>();
  const visit = (node: DocNode) => {
    const found = new Map<string, { comment: Comment; pieces: number[] }>();
    for (const [index, child] of (node.content ?? []).entries())
      for (const mark of child.marks ?? []) {
        const comment = commentOf(mark);
        if (!comment || seen.has(comment.id)) continue;
        const known = found.get(comment.id);
        if (known) known.pieces.push(index);
        else found.set(comment.id, { comment, pieces: [index] });
      }
    const byWords = new Map<string, CommentThread>();
    for (const [id, { comment, pieces }] of found) {
      seen.add(id);
      const words = pieces.join();
      const thread = byWords.get(words);
      if (thread) thread.comments.push(comment);
      else {
        const made = { block: node, comments: [comment] };
        byWords.set(words, made);
        threads.push(made);
      }
    }
    for (const child of node.content ?? []) visit(child);
  };
  visit(doc);
  return threads;
}

// everything that could end the attribute, start a formula or code, or break the line is written as an
// entity. a cell of a table ends at a |, which is written with a \ in front of it there
function attribute(text: string, inTable: boolean): string {
  const safe = text.replace(/[&<>"`$]/g, (char) => `&#${char.charCodeAt(0)};`).replace(/\r?\n/g, '&#10;');
  return inTable ? safe.replace(/\|/g, '\\|') : safe;
}

const plain = (text: string) =>
  text.replace(/&#(\d{1,6});/g, (_, code: string) => String.fromCodePoint(Number(code)));

export function commentTag(
  comment: { id: string; time: number | null },
  note: string,
  inTable = false,
): string {
  const time = comment.time === null ? '' : ` data-time="${new Date(comment.time).toISOString()}"`;
  return `<span data-comment="${attribute(comment.id, inTable)}"${time} data-note="${attribute(note, inTable)}">`;
}

export function readCommentTag(tag: string): { id: string; time: number | null; note: string } | null {
  const match = /^<span data-comment="([^"]+)"(?: data-time="([^"]*)")? data-note="([^"]*)">$/.exec(tag);
  if (!match) return null;
  const time = match[2] ? Date.parse(match[2]) : NaN;
  return { id: plain(match[1]!), time: Number.isNaN(time) ? null : time, note: plain(match[3]!) };
}
