// bases the way they go into a file, which can't look for pages itself: each view is a table or a list of what it
// shows, made of the blocks any page has, so that every kind of export can write it
import { BaseError } from '../../../core/bases/expression';
import type { PropertyId } from '../../../core/bases/definition';
import { blockText, embeddedBase, isBaseBlock } from '../../../core/bases/page';
import { pictureOf } from '../../../core/bases/pictures';
import { Base } from '../../../core/bases/run';
import type { BaseColumn, BaseRow } from '../../../core/bases/run';
import {
  dateText,
  display,
  isBlank,
  isDate,
  isFile,
  isImage,
  isLink,
  isProblem,
  isTag,
  isUrl,
} from '../../../core/bases/values';
import type { Value } from '../../../core/bases/values';
import type { Vault } from '../../../core/bases/vault';
import { fileName } from '../../../core/database';
import { displayTitle } from '../../../core/model';
import type { DocMark, DocNode, PageId, PageMeta, WorkspaceState } from '../../../core/model';
import { dateLocale, getLocale, t } from '../../i18n';
import { formatBytes } from '../../platform/attachments';
import { formatDay } from '../database/PropertyValue';
import { isName } from './BaseCell';
import { labelOf, totalWord } from './labels';
import { problemText } from './place';
import { listedVault } from './useBase';

const words = (text: string, ...marks: DocMark[]): DocNode[] =>
  text ? [{ type: 'text', text, ...(marks.length ? { marks } : {}) }] : [];
const line = (content: DocNode[]): DocNode => ({ type: 'paragraph', ...(content.length ? { content } : {}) });
const joined = (parts: DocNode[][], separator: string): DocNode[] =>
  parts
    .filter((part) => part.length)
    .flatMap((part, index) => (index ? [...words(separator), ...part] : part));
const toPage = (page: PageMeta, label = displayTitle(page)): DocNode[] => [
  { type: 'pageLink', attrs: { id: page.id, label, alias: label } },
];
const toWeb = (url: string, label: string): DocNode[] =>
  words(label.replace(/^https?:\/\//i, ''), { type: 'link', attrs: { href: url } });

function dateWords(time: number): string {
  const text = dateText(time);
  return text.length === 10
    ? formatDay(text)
    : new Date(time).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' });
}

function said(value: Value, vault: Vault): DocNode[] {
  if (isProblem(value) || isBlank(value)) return [];
  if (typeof value === 'boolean') return words(value ? '☑' : '☐');
  if (Array.isArray(value))
    return joined(
      value.map((item) => said(item, vault)),
      ', ',
    );
  if (value === null || typeof value !== 'object') return words(display(value, getLocale()));
  if (isDate(value)) return words(dateWords(value.date));
  if (isLink(value) || isFile(value)) {
    const page = vault.at(value)?.page;
    if (!page) return words(display(value));
    return isLink(value) ? toPage(page, value.link) : toPage(page);
  }
  if (isUrl(value)) return toWeb(value.url, value.label);
  if (isTag(value)) return words(`#${value.tag}`);
  if (isImage(value)) {
    const picture = pictureOf(value, vault);
    if (!picture || 'colour' in picture) return [];
    return 'url' in picture ? toWeb(picture.url, picture.url) : words(fileName(picture.path));
  }
  return words(display(value, getLocale()));
}

function part(row: BaseRow, id: PropertyId, vault: Vault): DocNode[] {
  if (isName(id)) {
    const page = row.pageId ? vault.state.pages[row.pageId] : undefined;
    return page ? toPage(page) : words(fileName(row.path));
  }
  const value = row.value(id);
  return id === 'file.size' && typeof value === 'number' ? words(formatBytes(value)) : said(value, vault);
}

// one view, or null when there is none of that number
function drawView(base: Base, at: number, vault: Vault): DocNode[] {
  const { definition, error, groups, rows: all, ...shown } = base.view(at);
  if (error) return [line(words(problemText(error), { type: 'italic' }))];
  const columns = shown.columns.map(({ id }): BaseColumn => ({ id, label: labelOf(id, base.definition) }));

  const table = (rows: BaseRow[]): DocNode[] => {
    const cells = (type: 'tableHeader' | 'tableCell', of: (column: BaseColumn) => DocNode[]): DocNode => ({
      type: 'tableRow',
      content: columns.map((column) => ({ type, content: [line(of(column))] })),
    });
    const { summaries } = definition;
    const totals = definition.type === 'table' && rows.length > 0 && columns.some(({ id }) => summaries[id]);
    const total = ({ id }: BaseColumn) => {
      const picked = summaries[id];
      if (!picked) return [];
      const values = rows.map((row) => row.value(id));
      return [
        ...words(`${totalWord(picked)} `, { type: 'bold' }),
        ...said(base.total(picked, values), vault),
      ];
    };
    return [
      {
        type: 'table',
        content: [
          cells('tableHeader', ({ label }) => words(label)),
          ...rows.map((row) => cells('tableCell', ({ id }) => part(row, id, vault))),
          ...(totals ? [cells('tableCell', total)] : []),
        ],
      },
    ];
  };

  const list = (rows: BaseRow[]): DocNode[] => {
    const { markers, nested, separator } = definition;
    const items = rows.map((row): DocNode[] => {
      const filled = columns
        .map(({ id, label }) => ({ label, content: part(row, id, vault) }))
        .filter(({ content }) => content.length);
      const [first = { label: '', content: part(row, 'file.name', vault) }, ...rest] = filled;
      if (!nested)
        return [
          line(
            joined(
              [first, ...rest].map(({ content }) => content),
              separator,
            ),
          ),
        ];
      const under = rest.map(({ label, content }): DocNode => ({
        type: 'listItem',
        content: [line([...words(`${label}: `), ...content])],
      }));
      return [line(first.content), ...(under.length ? [{ type: 'bulletList', content: under }] : [])];
    });
    if (!items.length) return [];
    if (markers === 'none') return items.flat();
    return [
      {
        type: markers === 'number' ? 'orderedList' : 'bulletList',
        content: items.map((content) => ({ type: 'listItem', content })),
      },
    ];
  };

  const draw = definition.type === 'list' ? list : table;
  if (!groups) return draw(all);
  const by = labelOf(definition.groupBy!.property, base.definition);
  return groups.flatMap(({ value, rows }) => {
    const name = isBlank(value)
      ? words(t('database.groupNone', { name: by }))
      : typeof value === 'boolean'
        ? words(t(value ? 'database.groupChecked' : 'database.groupUnchecked'))
        : said(value, vault);
    const bold = name.map((node) =>
      node.type === 'text' ? { ...node, marks: [...(node.marks ?? []), { type: 'bold' }] } : node,
    );
    return [line(bold), ...draw(rows)];
  });
}

// a base with a page of its own has all of its views there. one inside a page shows the view that is named, or
// the one it opens with
export function drawBase(
  source: string,
  vault: Vault,
  self: PageId,
  show: 'all' | string | null,
): DocNode[] | null {
  let base: Base;
  try {
    base = new Base(source, vault, { self, locale: getLocale() });
  } catch (error) {
    // what can't be read stays the text it is
    if (error instanceof BaseError) return null;
    throw error;
  }
  const { views } = base.definition;
  if (show !== 'all' || views.length === 1) {
    const at = views.findIndex(({ name }) => name.toLowerCase() === show?.toLowerCase());
    return drawView(base, Math.max(0, at), vault);
  }
  return views.flatMap(({ name }, at) => [
    { type: 'heading', attrs: { level: 2 }, content: words(name) },
    ...drawView(base, at, vault),
  ]);
}

export function withBasesDrawn(doc: DocNode, vault: Vault, self: PageId): DocNode {
  const { state } = vault;
  const whole = state.pages[self]?.kind === 'base';
  const visit = (node: DocNode): DocNode[] => {
    if (isBaseBlock(node)) return drawBase(blockText(node), vault, self, whole ? 'all' : null) ?? [node];
    const embedded = embeddedBase(state, node);
    // its link stays above it, as the title of what is there
    if (embedded) return [node, ...(drawBase(embedded.text, vault, self, embedded.view) ?? [])];
    return [node.content ? { ...node, content: node.content.flatMap(visit) } : node];
  };
  return { ...doc, content: (doc.content ?? []).flatMap(visit) };
}

export async function drawnDocs(state: WorkspaceState, ids: PageId[]): Promise<Map<PageId, DocNode>> {
  const vault = await listedVault(state);
  return new Map(ids.map((id) => [id, withBasesDrawn(state.docs[id]!, vault, id)]));
}
