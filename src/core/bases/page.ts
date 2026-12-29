// a base with a file of its own, Books.base, as a page: one block of code that holds what the file says exactly
import { walk } from '../doc';
import type { DocNode, PageMeta, WorkspaceState } from '../model';
import { isEffectivelyTrashed } from '../tree';

const LANGUAGE = 'base';

// what a file has around its text that is none of its words: the mark of its encoding, and how its lines end
const plain = (text: string) => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

export function baseDoc(text: string): DocNode {
  const words = plain(text);
  return {
    type: 'doc',
    content: [
      {
        type: 'codeBlock',
        attrs: { language: LANGUAGE },
        ...(words ? { content: [{ type: 'text', text: words }] } : {}),
      },
    ],
  };
}

export const isBaseBlock = (node: DocNode): boolean =>
  node.type === 'codeBlock' && node.attrs?.language === LANGUAGE;

export const blockText = (block: DocNode | undefined): string =>
  (block?.content ?? []).map((node) => node.text ?? '').join('');

export function isBaseDoc(doc: DocNode): boolean {
  const [block, ...rest] = doc.content ?? [];
  return !!block && rest.length === 0 && isBaseBlock(block);
}

export const baseText = (doc: DocNode | undefined): string => blockText(doc?.content?.[0]);

// the base a line shows when it is nothing but ![[File.base]], with the view named after its #
export function embeddedBase(
  { pages, docs }: WorkspaceState,
  line: DocNode,
): { text: string; view: string | null } | null {
  const [link, ...rest] = line.type === 'paragraph' ? (line.content ?? []) : [];
  if (link?.type !== 'pageLink' || rest.length || link.attrs?.embed !== true) return null;
  const { id, anchor } = link.attrs;
  if (typeof id !== 'string' || pages[id]?.kind !== 'base' || !docs[id]) return null;
  if (isEffectivelyTrashed(pages, id)) return null;
  return { text: baseText(docs[id]), view: typeof anchor === 'string' ? anchor : null };
}

export function showsBase(state: WorkspaceState, doc: DocNode): boolean {
  let found = false;
  walk(doc, (node) => {
    found ||= isBaseBlock(node) || embeddedBase(state, node) !== null;
    return !found;
  });
  return found;
}

// the text its file gets. one that says the same as before stays as it is to the letter
export function baseFile(doc: DocNode | undefined, before?: string): string {
  const text = baseText(doc);
  if (before === undefined) return text;
  if (plain(before) === text) return before;
  return `${before.startsWith('\uFEFF') ? '\uFEFF' : ''}${before.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text}`;
}

// a canvas and a base are files with a form of their own, words put on one would end up nowhere
export function takesDoc(page: Pick<PageMeta, 'kind'>, doc: DocNode): boolean {
  if (page.kind === 'base') return isBaseDoc(doc);
  return page.kind !== 'canvas' || !doc.content?.length || doc.content.some((node) => node.type === 'canvas');
}
