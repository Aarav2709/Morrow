// a base with a file of its own, Books.base, as a page: one block of code that holds what the file says exactly
import type { DocNode, PageMeta } from '../model';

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

export function isBaseDoc(doc: DocNode): boolean {
  const [block, ...rest] = doc.content ?? [];
  return !!block && rest.length === 0 && block.type === 'codeBlock' && block.attrs?.language === LANGUAGE;
}

export function baseText(doc: DocNode | undefined): string {
  return (doc?.content?.[0]?.content ?? []).map((node) => node.text ?? '').join('');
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
