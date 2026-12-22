import { TextSelection } from '@tiptap/pm/state';
import type { Transaction } from '@tiptap/pm/state';
import type { Node as ProseNode } from '@tiptap/pm/model';
import { lineContent } from './turnInto';

// the line the cursor is on becomes the title of a toggle, a heading when it is given a level, with an empty
// line inside to write in. says no where a toggle can't be
export function lineToToggle(tr: Transaction, level: number | null): boolean {
  const { $from } = tr.selection;
  const line = $from.parent;
  const { details, detailsSummary, detailsContent, paragraph } = tr.doc.type.schema.nodes;
  if (!details || !detailsSummary || !detailsContent || !paragraph || $from.depth < 1) return false;
  if (line.type.name !== 'paragraph' && line.type.name !== 'heading') return false;
  const parent = $from.node($from.depth - 1);
  const index = $from.index($from.depth - 1);
  if (!parent.canReplaceWith(index, index + 1, details)) return false;
  const start = $from.before();
  const at = $from.parentOffset;
  const title = lineContent(detailsSummary, line);
  const toggle = details.create({ open: true }, [
    detailsSummary.create(level ? { level } : null, title),
    detailsContent.create(null, paragraph.create()),
  ]);
  tr.replaceWith(start, start + line.nodeSize, toggle);
  tr.setSelection(TextSelection.create(tr.doc, start + 2 + Math.min(at, title.size)));
  return true;
}

const isHeading = (node: ProseNode): boolean =>
  node.type.name === 'heading' || (node.type.name === 'details' && !!node.firstChild?.attrs.level);

// a line turned into a toggle takes in the blocks under it, up to the next heading of any level or toggle
// heading, and folds them away. a smaller heading under a toggle heading starts its own part and stays out.
// a toggle without a title is a new one to write in, it leaves what is under it alone
export function foldSection(tr: Transaction, end?: ProseNode | null): void {
  const { $from } = tr.selection;
  let depth = $from.depth;
  while (depth > 0 && $from.node(depth).type.name !== 'details') depth--;
  if (depth === 0) return;
  const toggle = $from.node(depth);
  if (!toggle.firstChild?.content.size) return;
  const togglePos = $from.before(depth);
  const parent = $from.node(depth - 1);
  const taken: ProseNode[] = [];
  for (let next = $from.index(depth - 1) + 1; next < parent.childCount; next++) {
    const block = parent.child(next);
    if (block === end || isHeading(block)) break;
    taken.push(block);
  }
  // nothing under it but empty lines leaves the toggle as it was made
  if (!taken.some((block) => block.textContent.trim() || block.isAtom || !block.isTextblock)) return;
  const size = taken.reduce((sum, block) => sum + block.nodeSize, 0);
  const after = togglePos + toggle.nodeSize;
  const content = toggle.lastChild!;
  const contentStart = after - 1 - content.nodeSize;
  tr.delete(after, after + size);
  tr.replaceWith(contentStart + 1, contentStart + 1 + content.content.size, taken);
  tr.setNodeMarkup(togglePos, undefined, { ...toggle.attrs, open: false });
}
