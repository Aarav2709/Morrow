import { KNOWN_MARK_TYPES, KNOWN_NODE_TYPES, MAX_DOC_DEPTH, MAX_DOC_NODES } from './model';
import type { DocMark, DocNode } from './model';
import { fail, ok } from './result';
import type { Result } from './result';

// checks structure and size only, unknown node types are allowed and preserved
export function validateDoc(value: unknown): Result<DocNode> {
  if (!isRecord(value) || value.type !== 'doc') return fail('Document must be an object of type "doc".');
  let count = 0;
  const stack: Array<{ node: unknown; depth: number }> = [{ node: value, depth: 0 }];
  while (stack.length > 0) {
    const { node, depth } = stack.pop()!;
    if (depth > MAX_DOC_DEPTH) return fail('Document is nested too deeply.');
    if (++count > MAX_DOC_NODES) return fail('Document is too large.');
    if (!isRecord(node) || typeof node.type !== 'string' || node.type.length === 0) {
      return fail('Document contains an invalid node.');
    }
    if (node.text !== undefined && typeof node.text !== 'string') return fail('Text node has invalid text.');
    if (node.attrs !== undefined && !isRecord(node.attrs)) return fail('Node has invalid attributes.');
    if (node.marks !== undefined) {
      if (!Array.isArray(node.marks)) return fail('Node has invalid marks.');
      for (const mark of node.marks) {
        if (!isRecord(mark) || typeof mark.type !== 'string') return fail('Node has an invalid mark.');
      }
    }
    if (node.content !== undefined) {
      if (!Array.isArray(node.content)) return fail('Node has invalid content.');
      for (const child of node.content) stack.push({ node: child, depth: depth + 1 });
    }
  }
  return ok(value as unknown as DocNode);
}

// node and mark types this version cannot edit safely
export function findUnknownTypes(doc: DocNode): string[] {
  const unknown = new Set<string>();
  walk(doc, (node) => {
    if (!KNOWN_NODE_TYPES.has(node.type)) unknown.add(node.type);
    for (const mark of node.marks ?? []) if (!KNOWN_MARK_TYPES.has(mark.type)) unknown.add(mark.type);
  });
  return [...unknown];
}

// depth first walk, return false from the visitor to skip children
export function walk(doc: DocNode, visit: (node: DocNode, parent: DocNode | null) => boolean | void): void {
  const stack: Array<{ node: DocNode; parent: DocNode | null }> = [{ node: doc, parent: null }];
  while (stack.length > 0) {
    const { node, parent } = stack.pop()!;
    if (visit(node, parent) === false) continue;
    const children = node.content ?? [];
    for (let i = children.length - 1; i >= 0; i--) stack.push({ node: children[i]!, parent: node });
  }
}

// a comment is a mark on the words it is about, holding what it says as blocks of its own
const bodyOf = (mark: DocMark): DocNode[] | null =>
  mark.type === 'comment' && Array.isArray(mark.attrs?.body) ? (mark.attrs.body as DocNode[]) : null;

// like walk, and then what the comments on the page say, each of them once however many pieces its words
// are in
export function walkWithComments(doc: DocNode, visit: (node: DocNode) => boolean | void): void {
  const seen = new Set<unknown>();
  const bodies: DocNode[][] = [];
  walk(doc, (node) => {
    for (const mark of node.marks ?? []) {
      const body = bodyOf(mark);
      if (!body || seen.has(mark.attrs!.id)) continue;
      seen.add(mark.attrs!.id);
      bodies.push(body);
    }
    return visit(node);
  });
  for (const content of bodies) walk({ type: 'doc', content }, visit);
}

// changes every node of a page and of the comments on it, `change` goes on into a node by itself
export function mapComments(node: DocNode, change: (node: DocNode) => DocNode): DocNode {
  if (!node.marks?.some(bodyOf)) return node;
  return {
    ...node,
    marks: node.marks.map((mark) => {
      const body = bodyOf(mark);
      return body ? { ...mark, attrs: { ...mark.attrs, body: body.map(change) } } : mark;
    }),
  };
}

// a date mention as people read it, like Oct 17, 2026
function readableDate(key: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return key;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

// a line with nothing on it, and a page nothing was written on yet
export function isBlankBlock(node: DocNode): boolean {
  return node.type === 'paragraph' && !node.content?.length;
}

export function isBlankDoc(doc: DocNode | undefined): boolean {
  return (doc?.content ?? []).every(isBlankBlock);
}

export function inlineText(node: DocNode): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak' || node.type === 'softBreak') return '\n';
  if (node.type === 'pageLink') return String(node.attrs?.alias ?? node.attrs?.label ?? '');
  if (node.type === 'dateMention')
    return `${readableDate(String(node.attrs?.date ?? ''))}${node.attrs?.time ? ` ${String(node.attrs.time)}` : ''}`;
  if (node.type === 'inlineMath') return String(node.attrs?.latex ?? '');
  if (node.type === 'linkMention') return String(node.attrs?.title || node.attrs?.href || '');
  return (node.content ?? []).map(inlineText).join('');
}

export function docToPlainText(doc: DocNode): string {
  const lines: string[] = [];
  const visit = (node: DocNode) => {
    if (
      node.type === 'paragraph' ||
      node.type === 'heading' ||
      node.type === 'codeBlock' ||
      node.type === 'detailsSummary'
    ) {
      const text = inlineText(node);
      if (text.length > 0) lines.push(text);
      if (node.type === 'codeBlock' && node.attrs?.caption) lines.push(String(node.attrs.caption));
      return;
    }
    if (node.type === 'image' && node.attrs?.alt) lines.push(String(node.attrs.alt));
    if (node.type === 'bookmark') lines.push(String(node.attrs?.title || node.attrs?.href || ''));
    if (node.type === 'rawBlock' && node.attrs?.text) lines.push(String(node.attrs.text));
    if (node.type === 'blockMath' && node.attrs?.latex) lines.push(String(node.attrs.latex));
    // canvases are searched by the words on their cards
    if (node.type === 'canvas' && Array.isArray(node.attrs?.nodes)) {
      for (const card of node.attrs.nodes as Array<{ text?: unknown; label?: unknown; url?: unknown }>) {
        for (const value of [card.text, card.label, card.url])
          if (typeof value === 'string' && value) lines.push(value);
      }
    }
    if (node.type === 'fileAttachment' && node.attrs?.name) lines.push(String(node.attrs.name));
    for (const child of node.content ?? []) visit(child);
  };
  visit(doc);
  return lines.join('\n');
}

export function isDocEmpty(doc: DocNode): boolean {
  const blocks = doc.content ?? [];
  if (blocks.length === 0) return true;
  if (blocks.length > 1) return false;
  const only = blocks[0]!;
  return only.type === 'paragraph' && (only.content ?? []).length === 0;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function cloneDoc(doc: DocNode): DocNode {
  return JSON.parse(JSON.stringify(doc)) as DocNode;
}

// the cards of a canvas that show a file of the vault, a canvas is a page with this one block in it
const isFileCard = (card: unknown): card is { file: string } =>
  isRecord(card) && card.type === 'file' && typeof card.file === 'string';

// every stored file a document points at, through images, attachments and the cards of a canvas
export function fileIdsInDoc(doc: DocNode): string[] {
  const ids = new Set<string>();
  walkWithComments(doc, (node) => {
    if ((node.type === 'image' || node.type === 'fileAttachment') && typeof node.attrs?.fileId === 'string') {
      ids.add(node.attrs.fileId);
    } else if (node.type === 'canvas' && Array.isArray(node.attrs?.nodes)) {
      for (const card of node.attrs.nodes) if (isFileCard(card)) ids.add(card.file);
    }
  });
  return [...ids];
}

// points images, attachments and cards at new file ids, for files that were stored under a different id
export function remapFileIds(doc: DocNode, ids: ReadonlyMap<string, string>): DocNode {
  if (ids.size === 0) return doc;
  return mapFiles(doc, (id) => ids.get(id) ?? null);
}

// the same with a say in what else changes on an image or an attachment that gets another file
export function mapFiles(
  doc: DocNode,
  at: (id: string) => string | null,
  also: (node: DocNode) => Record<string, unknown> = () => ({}),
): DocNode {
  const visit = (node: DocNode): DocNode => {
    let next = mapComments(node, visit);
    if ((node.type === 'image' || node.type === 'fileAttachment') && typeof node.attrs?.fileId === 'string') {
      const id = at(node.attrs.fileId);
      if (id) next = { ...next, attrs: { ...node.attrs, ...also(node), fileId: id } };
    } else if (node.type === 'canvas' && Array.isArray(node.attrs?.nodes)) {
      const cards = node.attrs.nodes.map((card: unknown) => {
        const file = isFileCard(card) ? at(card.file) : null;
        return file ? { ...(card as object), file } : card;
      });
      next = { ...next, attrs: { ...node.attrs, nodes: cards } };
    }
    return next.content ? { ...next, content: next.content.map(visit) } : next;
  };
  return visit(doc);
}
