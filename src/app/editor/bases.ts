// a ```base block drawn as its views: a table, cards or a list of the pages it finds, kept up to date as
// pages change. the yaml stays in the block, so the page is still plain markdown obsidian reads too
import { Base } from '../../core/bases/run';
import type { BaseRow, BaseView } from '../../core/bases/run';
import { display, isProblem } from '../../core/bases/values';
import type { Value } from '../../core/bases/values';
import { Vault } from '../../core/bases/vault';
import { displayTitle } from '../../core/model';
import { getLocale, t } from '../i18n';
import { getSession, getState } from '../workspace';

const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  );

function link(pageId: string, label: string): string {
  const id = escape(encodeURIComponent(pageId));
  return `<a class="base-link" href="#/page/${id}" data-page-id="${escape(pageId)}">${escape(label)}</a>`;
}

function cell(value: Value): string {
  if (typeof value === 'boolean') return value ? '✓' : '';
  if (isProblem(value))
    return `<span class="base-error" title="${escape(value.problem.message)}">${escape(value.problem.message)}</span>`;
  return escape(display(value, getLocale()));
}

function viewHtml(view: BaseView): string {
  const { name, type } = view.definition;
  const title = (row: BaseRow) => {
    const page = row.pageId ? getState().pages[row.pageId] : undefined;
    return page ? displayTitle(page) : row.path;
  };
  const open = (row: BaseRow) => (row.pageId ? link(row.pageId, title(row)) : escape(title(row)));
  const head = `<div class="base-view-name">${escape(name)} <span>${view.rows.length}</span></div>`;
  if (view.error) return `${head}<div class="base-error">${escape(view.error.message)}</div>`;
  if (view.rows.length === 0) return `${head}<div class="base-empty">${escape(t('editor.baseEmpty'))}</div>`;
  const named = (column: string) => column === 'file.name' || column === 'file.basename';
  if (type === 'list')
    return `${head}<ul class="base-list">${view.rows.map((row) => `<li>${open(row)}</li>`).join('')}</ul>`;
  if (type === 'cards')
    return `${head}<div class="base-cards">${view.rows
      .map((row) => {
        const fields = view.columns
          .filter((column) => !named(column.id) && cell(row.value(column.id)))
          .map((column) => `<div><span>${escape(column.label)}</span>${cell(row.value(column.id))}</div>`)
          .join('');
        return `<div class="base-card">${open(row)}${fields}</div>`;
      })
      .join('')}</div>`;
  const header = view.columns.map((column) => `<th>${escape(column.label)}</th>`).join('');
  const body = view.rows
    .map(
      (row) =>
        `<tr>${view.columns
          .map((column) => `<td>${named(column.id) ? open(row) : cell(row.value(column.id))}</td>`)
          .join('')}</tr>`,
    )
    .join('');
  return `${head}<div class="base-table"><table><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table></div>`;
}

export function renderBase(source: string): { html: string; error: boolean } {
  if (!source.trim()) return { html: '', error: false };
  try {
    const session = getSession();
    const vault = new Vault(getState(), { pathOf: (id) => session.pathOf(id) });
    const base = new Base(source, vault, { locale: getLocale() });
    const views = base.definition.views.map((_, index) => viewHtml(base.view(index)));
    return { html: views.join(''), error: false };
  } catch (error) {
    return { html: escape(error instanceof Error ? error.message : String(error)), error: true };
  }
}

// redraws when pages change, a moment after the last change, so typing elsewhere stays quick
export function onPagesChange(redraw: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last = getState();
  const stop = getSession().subscribe(() => {
    const next = getState();
    if (next.pages === last.pages && next.docs === last.docs) return;
    last = next;
    if (timer) clearTimeout(timer);
    timer = setTimeout(redraw, 400);
  });
  return () => {
    if (timer) clearTimeout(timer);
    stop();
  };
}

export const SAMPLE_BASE = `filters:
  and:
    - file.hasTag("book")
formulas:
  short: 'if(pages < 300, "yes", "")'
views:
  - type: table
    name: Books
    order: [file.name, author, rating, formula.short]
    sort:
      - property: rating
        direction: DESC
`;
