import { docToDocx } from '../core/docx';
import type { DocxPicture } from '../core/docx';
import { htmlFileToMarkdown } from './htmlImport';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { drawIcons, iconsInDoc } from './iconExport';
import { mathFonts, mathStyles, renderMathHtml, usesMath } from './mathExport';
import {
  dailyInsertIndex,
  dailyTitle,
  dateKey,
  findDailyNote,
  findJournal,
  JOURNAL_TITLE,
} from '../core/daily';
import { fileIdsInDoc, remapFileIds } from '../core/doc';
import { parseCsv, planArchiveImport } from '../core/importer';
import type { ArchiveEntry } from '../core/importer';
import { canvasDoc, emptyCanvas } from '../core/canvas';
import type { Command } from '../core/commands';
import { applyCsvMapping, databaseFromCsv } from '../core/csvMerge';
import type { CsvTarget } from '../core/csvMerge';
import { defaultDatabase, fileIdsInProperties, findDatabaseOf, rowsOf } from '../core/database';
import { displayTitle } from '../core/model';
import type { FileId, FileMeta, PageId, PageKind, PropValue, Snapshot } from '../core/model';
import { databaseFromSubpages, fieldsForMove, releaseRow } from '../core/properties';
import { buildSite, docToHtml, standalonePage } from '../core/site';
import {
  applyTemplate,
  dailyTemplate,
  fillExtra,
  fillTemplate,
  findTemplatesPage,
  hasPlaceholder,
  pagePath,
  rowFromTemplate,
  TEMPLATE_FOR,
  TEMPLATES_TITLE,
} from '../core/templates';
import { writeProperty } from '../core/vault/pageFile';
import {
  attachmentNames,
  base64ToBytes,
  bytesToBase64,
  createBackup,
  pageMarkdown,
  parseBackup,
  planMarkdownImport,
  planRestore,
  referencedFileIds,
  safeFileName,
  withRestoredFiles,
  workspaceMarkdownFiles,
} from '../core/portability';
import type { BackupFile } from '../core/portability';
import { childrenOf, descendantsOf, isEffectivelyTrashed, livePages } from '../core/tree';
import { commitEditors } from './editor/commits';
import { storeFiles } from './platform/attachments';
import { desktop } from './platform/desktop';
import { newId, pickFiles, saveFile, stamp } from './platform/files';
import { getPreferences, setPreferences } from './platform/preferences';
import { navigate, openPage, parseRoute } from './router';
import type { Route } from './router';
import { getTabs } from './tabs';
import type { PaneId } from './tabs';
import { dateLocale, t, tp } from './i18n';
import { confirmAction, openDialog, setUi, toast } from './ui';
import { getSession, getState, run, runAll } from './workspace';
import { noteFavorite } from './favoriteOrder';

export function expandPage(id: PageId | null): void {
  if (!id) return;
  const expanded = getPreferences().expanded;
  if (!expanded.includes(id)) setPreferences({ expanded: [...expanded, id] });
}

export function createPage(
  options: { parentId?: PageId | null; title?: string; index?: number; open?: boolean; kind?: PageKind } = {},
): PageId | null {
  const id = newId();
  const parentId = options.parentId ?? null;
  const kind = options.kind ?? 'page';
  const result = run({
    type: 'page.create',
    id,
    parentId,
    now: Date.now(),
    title: options.title ?? '',
    kind,
    ...(kind === 'database' ? { database: defaultDatabase(newId) } : {}),
    ...(kind === 'canvas' ? { doc: canvasDoc(emptyCanvas()) } : {}),
    ...(options.index !== undefined ? { index: options.index } : {}),
  });
  if (!result.ok) return null;
  expandPage(parentId);
  if (options.open !== false) {
    setUi({ focusTitle: id, mobileSidebar: false });
    openPage(id);
  }
  return id;
}

// moves a page under a new parent, carrying its values into or out of a database as frontmatter
export function movePage(id: PageId, parentId: PageId | null, index?: number): boolean {
  const now = Date.now();
  const plan = fieldsForMove(getState().pages, id, parentId, newId);
  const commands: Command[] = [];
  if (plan?.database)
    commands.push({ type: 'database.set', id: plan.database.id, database: plan.database.database, now });
  if (plan)
    commands.push({
      type: 'page.setFields',
      id,
      properties: plan.fields.properties,
      extra: plan.fields.extra,
      now,
    });
  commands.push({ type: 'page.move', id, parentId, ...(index !== undefined ? { index } : {}) });
  return runAll(commands).ok;
}

// a page and its subpages become a database and its rows, their frontmatter turning into columns
export function turnIntoDatabase(id: PageId): void {
  const state = getState();
  const page = state.pages[id];
  if (!page || page.kind !== 'page' || page.encrypted || page.dailyDate) return;
  const now = Date.now();
  const adopted = databaseFromSubpages(state.pages, id, newId, () => defaultDatabase(newId));
  const result = runAll([
    { type: 'page.setKind', id, kind: 'database', now },
    { type: 'database.set', id, database: adopted.database, now },
    ...adopted.rows.map((row): Command => ({
      type: 'page.setFields',
      id: row.id,
      properties: row.properties,
      extra: row.extra,
      now,
    })),
  ]);
  if (!result.ok) return;
  const rows = childrenOf(result.value.pages, id).length;
  const columns = adopted.database.properties.length;
  toast(
    rows
      ? t('toasts.turnedIntoDatabase', {
          rows: rows === 1 ? t('toasts.databaseRowSingle') : t('toasts.databaseRowPlural', { count: rows }),
          columns:
            columns === 1
              ? t('toasts.databasePropertySingle')
              : t('toasts.databasePropertyPlural', { count: columns }),
        })
      : t('toasts.turnedIntoDatabaseEmpty'),
  );
}

// a database becomes an ordinary page again, every row keeping its values as frontmatter
export function turnIntoPage(id: PageId): void {
  const state = getState();
  const page = state.pages[id];
  if (!page || page.kind !== 'database' || !page.database) return;
  const now = Date.now();
  const database = page.database;
  runAll([
    ...childrenOf(state.pages, id).map((row): Command => ({
      type: 'page.setFields',
      id: row.id,
      properties: {},
      extra: releaseRow(row, database),
      now,
    })),
    { type: 'page.setKind', id, kind: 'page', now },
  ]);
}

// today's daily note, made from the daily template when it does not exist yet
export function ensureToday(date = new Date()): PageId | null {
  const state = getState();
  const key = dateKey(date);
  const existing = findDailyNote(state, key);
  if (existing) {
    // a note still titled with its date as another language writes it takes the app's language
    const title = dailyTitle(date, dateLocale());
    const automatic = [undefined, 'en', 'es', 'pt', 'ru', ...(navigator.languages ?? [])].map((locale) =>
      dailyTitle(date, locale),
    );
    if (existing.title !== title && automatic.includes(existing.title))
      run({ type: 'page.rename', id: existing.id, title, now: Date.now() });
    return existing.id;
  }
  let journal = findJournal(state);
  const now = Date.now();
  if (!journal) {
    const journalId = newId();
    const created = run({
      type: 'page.create',
      id: journalId,
      parentId: null,
      now,
      title: JOURNAL_TITLE,
      kind: 'journal',
    });
    if (!created.ok) return null;
    journal = created.value.pages[journalId]!;
  }
  const id = newId();
  const siblings = childrenOf(getState().pages, journal.id);
  const title = dailyTitle(date, dateLocale());
  const template = dailyTemplate(getState());
  const templateDoc = template ? getState().docs[template.id] : undefined;
  const result = run({
    type: 'page.create',
    id,
    parentId: journal.id,
    now,
    title,
    dailyDate: key,
    index: dailyInsertIndex(siblings, key),
    ...(template ? { tags: template.tags, icon: template.icon } : {}),
    ...(templateDoc ? { doc: applyTemplate(templateDoc, { title, date }) } : {}),
  });
  if (!result.ok) return null;
  if (template) carryTemplateFields(id, template.id, { title, date });
  expandPage(journal.id);
  return id;
}

export function openToday(date = new Date()): void {
  const id = ensureToday(date);
  if (!id) return;
  setUi({ mobileSidebar: false });
  openPage(id);
}

// a quick note from anywhere, added to the end of today's note with the time, a line starting [ ] becomes a task
export function captureToToday(text: string, date = new Date()): boolean {
  const clean = text.trim();
  if (!clean) return false;
  commitEditors();
  const id = ensureToday(date);
  if (!id) return false;
  const doc = getState().docs[id] ?? { type: 'doc', content: [] };
  const time = new Date().toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' });
  const blocks = clean.split(/\n{2,}/).map((part, index) => {
    const task = /^\[( |x)\]\s*/i.exec(part);
    const body = task ? part.slice(task[0].length) : part;
    const lines = body.split('\n').flatMap((line, i) => [
      ...(i > 0 ? [{ type: 'hardBreak' }] : []),
      // a web address on a line of its own, such as a shared link, can be clicked
      ...(line
        ? [
            /^https?:\/\/\S+$/.test(line.trim())
              ? { type: 'text', text: line.trim(), marks: [{ type: 'link', attrs: { href: line.trim() } }] }
              : { type: 'text', text: line },
          ]
        : []),
    ]);
    const content =
      index === 0 && !task
        ? [{ type: 'text', text: `${time} `, marks: [{ type: 'bold' }] }, ...lines]
        : lines;
    return task
      ? {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: task[1] !== ' ' },
              content: [{ type: 'paragraph', content }],
            },
          ],
        }
      : { type: 'paragraph', content };
  });
  const existing = (doc.content ?? []).filter(
    (node, _index, all) => !(all.length === 1 && node.type === 'paragraph' && !node.content?.length),
  );
  const result = run({
    type: 'page.setDoc',
    id,
    now: Date.now(),
    doc: { ...doc, content: [...existing, ...blocks] },
  });
  return result.ok;
}

// files shared from another app, such as a pdf, saved into the vault and added to the end of today's note,
// a picture shown as itself and anything else as an attachment
export async function captureFilesToToday(files: File[]): Promise<number> {
  commitEditors();
  const id = ensureToday();
  if (!id) return 0;
  const stored = await storeFiles(files, id);
  if (!stored.length) return 0;
  const doc = getState().docs[id] ?? { type: 'doc', content: [] };
  const blocks = stored.map((file) =>
    file.type.startsWith('image/')
      ? { type: 'image', attrs: { fileId: file.id, alt: file.name } }
      : { type: 'fileAttachment', attrs: { fileId: file.id, name: file.name, size: file.size } },
  );
  const existing = (doc.content ?? []).filter(
    (node, _index, all) => !(all.length === 1 && node.type === 'paragraph' && !node.content?.length),
  );
  const result = run({
    type: 'page.setDoc',
    id,
    now: Date.now(),
    doc: { ...doc, content: [...existing, ...blocks] },
  });
  return result.ok ? stored.length : 0;
}

export function createTemplatesPage(): PageId | null {
  // templates have a view of their own, with every template and a search
  const id =
    findTemplatesPage(getState())?.id ??
    createPage({ title: TEMPLATES_TITLE, kind: 'templates', open: false });
  if (!id) return null;
  navigate({ name: 'templates' });
  return id;
}

// a template's other properties, its frontmatter and its cover, go to a page made from it. text in them
// fills in {{date}} and {{title}} like the body does. what the page already has is kept, and what the template
// says about itself, which database it is for and when it repeats, stays with the template
function carryTemplateFields(
  pageId: PageId,
  templateId: PageId,
  values: { title: string; date: Date },
): void {
  const state = getState();
  const page = state.pages[pageId];
  const template = state.pages[templateId];
  if (!page || !template) return;
  const now = Date.now();
  const parent = page.parentId ? state.pages[page.parentId] : null;
  // in a database the template's values, kept by the properties' names, become the row's values
  const row = parent?.database ? rowFromTemplate(parent.database, template, values, newId) : null;
  const extra = { ...(row ? row.extra : fillExtra(template.extra, values)), ...page.extra };
  // database values only mean something in the same database, a template kept beside its rows
  const known = new Set(parent?.database?.properties.map((property) => property.id) ?? []);
  const carried = Object.fromEntries(
    Object.entries({ ...row?.properties, ...template.properties }).filter(
      ([key]) => known.has(key) && page.properties[key] === undefined,
    ),
  );
  const properties = { ...carried, ...page.properties };
  const extraChanged = Object.keys(extra).length !== Object.keys(page.extra).length;
  const propertiesChanged = Object.keys(carried).length > 0;
  if (row?.database && parent) run({ type: 'database.set', id: parent.id, database: row.database, now });
  if (extraChanged || propertiesChanged)
    run({
      type: 'page.setFields',
      id: pageId,
      ...(extraChanged ? { extra } : {}),
      ...(propertiesChanged ? { properties: properties as Record<string, PropValue> } : {}),
      now,
    });
  if (!page.cover && template.cover) run({ type: 'page.setCover', id: pageId, cover: template.cover, now });
}

// a new page that starts as a copy of a template, with its date and title fields filled in
// an empty page takes on a template, its text and its icon and tags where it has none of its own
export function applyTemplateTo(pageId: PageId, templateId: PageId): boolean {
  commitEditors();
  const state = getState();
  const page = state.pages[pageId];
  const template = state.pages[templateId];
  if (!page || !template) return false;
  const values = { title: displayTitle(page), date: new Date() };
  const doc = applyTemplate(
    state.docs[templateId] ?? { type: 'doc', content: [{ type: 'paragraph' }] },
    values,
  );
  const now = Date.now();
  if (!run({ type: 'page.setDoc', id: pageId, doc, now }).ok) return false;
  if (!page.icon && template.icon) run({ type: 'page.setIcon', id: pageId, icon: template.icon, now });
  if (page.tags.length === 0 && template.tags.length)
    run({ type: 'page.setTags', id: pageId, tags: template.tags, now });
  carryTemplateFields(pageId, templateId, values);
  return true;
}

export function createFromTemplate(templateId: PageId, parentId: PageId | null): PageId | null {
  const state = getState();
  const template = state.pages[templateId];
  if (!template) return null;
  const id = newId();
  const now = new Date();
  // the new page starts untitled, {{title}} reads as Untitled until the page is named. a template called
  // "Standup {{date}}" names its pages with the date filled in
  const title = hasPlaceholder(template.title)
    ? fillTemplate(template.title, { title: '', date: now }).trim()
    : '';
  const doc = applyTemplate(state.docs[templateId] ?? { type: 'doc', content: [{ type: 'paragraph' }] }, {
    title: displayTitle({ title }),
    date: now,
  });
  const result = run({
    type: 'page.create',
    id,
    parentId,
    now: now.getTime(),
    title,
    icon: template.icon,
    tags: template.tags,
    doc,
    ...(template.kind === 'database' && template.database
      ? { kind: 'database' as const, database: template.database }
      : {}),
  });
  if (!result.ok) return null;
  carryTemplateFields(id, templateId, { title: displayTitle({ title }), date: now });
  expandPage(parentId);
  setUi({ focusTitle: id, mobileSidebar: false });
  openPage(id);
  return id;
}

// the commands that make a new row of a database from one of its templates: the template's text, icon, tags
// and cover, and its values read as the database's properties by their names. options those values name that
// the database has not seen are added to it. a template called "Standup {{date}}" names the row with the date
export function templateRowCommands(
  dbId: PageId,
  templateId: PageId,
  options: { id: PageId; date: Date; now: number; title?: string; values?: Record<string, PropValue> },
): Command[] | null {
  const state = getState();
  const template = state.pages[templateId];
  const database = state.pages[dbId]?.database;
  if (!template || !database) return null;
  const { id, date, now } = options;
  const title =
    options.title ??
    (hasPlaceholder(template.title) ? fillTemplate(template.title, { title: '', date }).trim() : '');
  const values = { title: displayTitle({ title }), date };
  const row = rowFromTemplate(database, template, values, newId);
  return [
    ...(row.database ? [{ type: 'database.set' as const, id: dbId, database: row.database, now }] : []),
    {
      type: 'page.create',
      id,
      parentId: dbId,
      now,
      title,
      icon: template.icon,
      tags: template.tags,
      doc: applyTemplate(state.docs[templateId] ?? { type: 'doc', content: [{ type: 'paragraph' }] }, values),
      properties: { ...row.properties, ...options.values },
    },
    ...(Object.keys(row.extra).length
      ? [{ type: 'page.setFields' as const, id, extra: row.extra, now }]
      : []),
    ...(template.cover ? [{ type: 'page.setCover' as const, id, cover: template.cover, now }] : []),
  ];
}

// a new row of a database made from one of its templates, in one step that one undo takes back
export function createRowFromTemplate(
  dbId: PageId,
  templateId: PageId,
  values: Record<string, PropValue> = {},
): PageId | null {
  commitEditors();
  const id = newId();
  const commands = templateRowCommands(dbId, templateId, { id, date: new Date(), now: Date.now(), values });
  return commands && runAll(commands).ok ? id : null;
}

// a new template for a database's rows, empty and opened to be written. it names the database by its path
export function newDatabaseTemplate(dbId: PageId): PageId | null {
  const state = getState();
  if (!state.pages[dbId]?.database) return null;
  const container = findTemplatesPage(state)?.id ?? createTemplatesPageQuietly();
  if (!container) return null;
  const id = newId();
  const now = Date.now();
  const result = runAll([
    { type: 'page.create', id, parentId: container, now },
    { type: 'page.setFields', id, extra: { [TEMPLATE_FOR]: `[[${pagePath(getState(), dbId)}]]` }, now },
  ]);
  if (!result.ok) return null;
  setUi({ focusTitle: id, mobileSidebar: false });
  openPage(id);
  return id;
}

// copies a page into the templates page so new pages can start from it
export function saveAsTemplate(id: PageId): void {
  const state = getState();
  const page = state.pages[id];
  if (!page) return;
  const container = findTemplatesPage(state)?.id ?? createTemplatesPageQuietly();
  if (!container) return;
  const copy = newId();
  const result = run({
    type: 'page.create',
    id: copy,
    parentId: container,
    now: Date.now(),
    title: displayTitle(page),
    icon: page.icon,
    tags: page.tags,
    doc: state.docs[id] ?? { type: 'doc', content: [{ type: 'paragraph' }] },
  });
  // the template keeps the page's other properties and cover as they are, filled in when it's used. a
  // database's row keeps its values by their names too, and which database it is for
  const parent = page.parentId ? state.pages[page.parentId] : undefined;
  const rowValues = parent?.database
    ? Object.fromEntries(
        parent.database.properties.flatMap((prop) => {
          const written = writeProperty(prop, page.properties[prop.id]);
          return written === undefined ? [] : [[prop.name, written]];
        }),
      )
    : {};
  const extra = parent?.database
    ? { ...page.extra, ...rowValues, [TEMPLATE_FOR]: `[[${pagePath(state, parent.id)}]]` }
    : page.extra;
  if (result.ok) {
    const now = Date.now();
    if (Object.keys(extra).length) run({ type: 'page.setFields', id: copy, extra, now });
    if (page.cover) run({ type: 'page.setCover', id: copy, cover: page.cover, now });
  }
  if (result.ok)
    toast(t('toasts.savedAsTemplate', { title: displayTitle(page) }), {
      action: { label: t('toasts.open'), run: () => openPage(copy) },
    });
}

export function createTemplatesPageQuietly(): PageId | null {
  return createPage({ title: TEMPLATES_TITLE, kind: 'templates', open: false });
}

export function revealPage(id: PageId): void {
  const path = getSession().pathOf(id);
  if (path !== null) void desktop?.vault?.reveal(path);
}

// the sides of the open tab that show something, a split tab has two
function panesShowing(match: (route: Route) => boolean): PaneId[] {
  const { tabs, active } = getTabs();
  const side = tabs.find((tab) => tab.id === active)?.side;
  const panes: PaneId[] = [];
  if (match(parseRoute(window.location.hash))) panes.push('main');
  if (side && match(parseRoute(side.hash))) panes.push('side');
  return panes;
}

export function trashPage(id: PageId): void {
  const state = getState();
  const page = state.pages[id];
  if (!page) return;
  const affected = panesShowing(
    (route) =>
      route.name === 'page' &&
      (route.id === id || descendantsOf(state.pages, id).some((child) => child.id === route.id)),
  );
  const result = run({ type: 'page.trash', id, now: Date.now() });
  if (!result.ok) return;
  for (const pane of affected) {
    if (page.parentId && !isEffectivelyTrashed(result.value.pages, page.parentId))
      navigate({ name: 'page', id: page.parentId, find: null }, { pane });
    else navigate({ name: 'home' }, { pane });
  }
  toast(t('toasts.movedToTrash', { title: displayTitle(page) }), {
    action: {
      label: t('toasts.undo'),
      run: () => {
        const restored = run({ type: 'page.restore', id });
        if (restored.ok) for (const pane of affected) navigate({ name: 'page', id, find: null }, { pane });
      },
    },
  });
}

// rows picked in a database moved to the trash together, one undo brings them all back
export function trashRows(ids: PageId[]): boolean {
  const live = ids.filter((id) => getState().pages[id] && !getState().pages[id]!.trashedAt);
  if (!live.length) return false;
  const now = Date.now();
  const result = runAll(live.map((id) => ({ type: 'page.trash' as const, id, now })));
  if (!result.ok) return false;
  toast(tp('toasts.rowsMovedToTrash', live.length), {
    action: {
      label: t('toasts.undo'),
      run: () => void runAll(live.map((id) => ({ type: 'page.restore' as const, id }))),
    },
  });
  return true;
}

export function restorePage(id: PageId): void {
  const page = getState().pages[id];
  if (!page) return;
  const result = run({ type: 'page.restore', id });
  if (result.ok)
    toast(t('toasts.restoredPage', { title: displayTitle(page) }), {
      action: { label: t('toasts.open'), run: () => openPage(id) },
    });
}

export function deleteForever(id: PageId): void {
  const state = getState();
  const page = state.pages[id];
  if (!page) return;
  const count = descendantsOf(state.pages, id).length;
  confirmAction({
    title: t('dialogs.confirmDelete.title', { title: displayTitle(page) }),
    body:
      count > 0
        ? count === 1
          ? t('dialogs.confirmDelete.bodySubpagesSingle')
          : t('dialogs.confirmDelete.bodySubpagesPlural', { count })
        : t('dialogs.confirmDelete.bodyNoSubpages'),
    confirmLabel: t('dialogs.confirmDelete.confirmButton'),
    danger: true,
    onConfirm: () => {
      const files = filesOf([id, ...descendantsOf(state.pages, id).map((page) => page.id)]);
      const result = run({ type: 'page.deleteForever', id });
      if (result.ok) void removeFilesLeftBehind(files);
      if (result.ok)
        for (const pane of panesShowing((route) => route.name === 'page' && !result.value.pages[route.id]))
          navigate({ name: 'trash' }, { pane });
    },
  });
}

export function emptyTrash(count: number): void {
  confirmAction({
    title: t('dialogs.emptyTrash.title'),
    body: count === 1 ? t('dialogs.emptyTrash.bodySingle') : t('dialogs.emptyTrash.bodyPlural', { count }),
    confirmLabel: t('dialogs.emptyTrash.confirmButton'),
    danger: true,
    onConfirm: () => {
      const live = new Set(livePages(getState().pages).map((page) => page.id));
      const files = filesOf(Object.keys(getState().pages).filter((id) => !live.has(id)));
      if (run({ type: 'trash.empty' }).ok) void removeFilesLeftBehind(files);
    },
  });
}

// the images and files the pages hold, in their words and in a row's files properties
function filesOf(ids: PageId[]): Set<FileId> {
  const state = getState();
  return new Set(
    ids.flatMap((id) => {
      const page = state.pages[id];
      const doc = state.docs[id];
      return [
        ...(doc ? fileIdsInDoc(doc) : []),
        ...(page ? fileIdsInProperties(page.properties, findDatabaseOf(state, page)?.database) : []),
      ];
    }),
  );
}

// once pages are deleted for good, the files only they used are deleted from the attachments folder too.
// a file another page, the trash or a page version still uses stays
async function removeFilesLeftBehind(files: Set<FileId>): Promise<void> {
  if (files.size === 0) return;
  // a locked page's content isn't known, it might use the same files
  const { pages, docs } = getState();
  if (Object.values(pages).some((page) => page.encrypted && !docs[page.id])) return;
  try {
    await getSession().flush();
    const used = await usedFileIds();
    const unused = [...files].filter((id) => !used.has(getSession().currentFileId(id)));
    if (unused.length) await getSession().deleteFiles(unused);
  } catch (error) {
    console.warn('Morrow could not remove the files of deleted pages:', error);
  }
}

// every file a page or page version uses, by where it is now. a folder renamed with its page takes its
// pictures along while pages still name them by where they were, which would otherwise count them unused
async function usedFileIds(): Promise<Set<FileId>> {
  const session = getSession();
  const used = new Set([...referencedFileIds(getState())].map((id) => session.currentFileId(id)));
  const state = getState();
  for (const snapshot of await session.allSnapshots()) {
    const page = state.pages[snapshot.pageId];
    const database = page ? findDatabaseOf(state, page)?.database : null;
    for (const id of [...fileIdsInDoc(snapshot.doc), ...fileIdsInProperties(snapshot.properties, database)])
      used.add(session.currentFileId(id));
  }
  return used;
}

// pages left in the trash longer than the days set in Settings are deleted for good, with the files only
// they used. runs when morrow opens and every few hours while it stays open
export function emptyOldTrash(now = Date.now()): void {
  const days = getPreferences().trashDays;
  if (!days) return;
  const { pages } = getState();
  const old = Object.values(pages).filter(
    (page) => page.trashedAt !== null && page.trashedAt < now - days * 86_400_000,
  );
  if (!old.length) return;
  const ids = old.flatMap((page) => [page.id, ...descendantsOf(pages, page.id).map((child) => child.id)]);
  const files = filesOf(ids);
  let removed = false;
  for (const page of old)
    if (getState().pages[page.id]) removed = run({ type: 'page.deleteForever', id: page.id }).ok || removed;
  if (removed) void removeFilesLeftBehind(files);
}

export function duplicatePage(id: PageId): void {
  const copyId = newId();
  const result = run({ type: 'page.duplicate', id, newId: copyId, now: Date.now() });
  if (result.ok) openPage(copyId);
}

// archived pages leave the sidebar, the page itself stays open where it is
export function setArchived(id: PageId, archived: boolean): void {
  const page = getState().pages[id];
  if (!page) return;
  const result = run({ type: 'page.setArchived', id, now: archived ? Date.now() : null });
  if (!result.ok || !archived) return;
  toast(t('toasts.archived', { title: displayTitle(page) }), {
    action: { label: t('toasts.undo'), run: () => run({ type: 'page.setArchived', id, now: null }) },
  });
}

export function toggleFavorite(id: PageId): void {
  const page = getState().pages[id];
  if (!page) return;
  run({ type: 'page.setFavorite', id, favorite: !page.favorite });
  void noteFavorite(id, !page.favorite);
}

async function fileIndex(): Promise<Record<FileId, FileMeta>> {
  return Object.fromEntries((await getSession().listFiles()).map((file) => [file.id, file]));
}

async function zipAttachments(
  paths: Map<FileId, string>,
  entries: Record<string, Uint8Array>,
  prefix: string,
) {
  for (const [id, path] of paths) {
    const file = await getSession().getFile(id);
    if (file) entries[`${prefix}${path}`] = new Uint8Array(file.data);
  }
}

function zipBytes(entries: Record<string, Uint8Array>): Uint8Array<ArrayBuffer> {
  return zipSync(entries, { level: 6 }) as Uint8Array<ArrayBuffer>;
}

// a page with attachments exports as a zip so its images travel with it
export async function exportPageMarkdown(id: PageId): Promise<void> {
  commitEditors();
  const state = getState();
  const page = state.pages[id];
  const doc = state.docs[id];
  if (!page || !doc) return;
  if (page.encrypted) {
    toast(t('toasts.encryptedNotExported'), {
      tone: 'error',
    });
    return;
  }
  const name = safeFileName(displayTitle(page));
  const ids = fileIdsInDoc(doc);
  if (ids.length === 0) {
    saveFile(`${name}.md`, pageMarkdown(state, id), 'text/markdown;charset=utf-8');
    return;
  }
  const names = attachmentNames(ids, await fileIndex());
  const paths = new Map([...names].map(([fileId, file]) => [fileId, `attachments/${file}`]));
  const entries: Record<string, Uint8Array> = {
    [`${name}/${name}.md`]: strToU8(pageMarkdown(state, id, (fileId) => paths.get(fileId) ?? null)),
  };
  await zipAttachments(paths, entries, `${name}/`);
  saveFile(`${name}.zip`, zipBytes(entries), 'application/zip');
}

// a page as one html file that opens in any browser, its pictures held inside it so nothing else is needed
export async function exportPageHtml(id: PageId): Promise<void> {
  commitEditors();
  const state = getState();
  const page = state.pages[id];
  const doc = state.docs[id];
  if (!page || !doc) return;
  if (page.encrypted) {
    toast(t('toasts.encryptedNotExported'), { tone: 'error' });
    return;
  }
  const pictures = new Map<string, string>();
  for (const fileId of fileIdsInDoc(doc)) {
    const file = await getSession().getFile(fileId);
    if (file)
      pictures.set(fileId, `data:${file.meta.type};base64,${bytesToBase64(new Uint8Array(file.data))}`);
  }
  const renderIcon = await drawIcons([page.icon, ...iconsInDoc(doc)]);
  const body = docToHtml(doc, {
    titleOf: (other) => (state.pages[other] ? displayTitle(state.pages[other]!) : null),
    // other pages are not in the file, a link to one goes to the file it would be exported to beside this one
    href: (other) =>
      state.pages[other] && !state.pages[other]!.encrypted && !isEffectivelyTrashed(state.pages, other)
        ? `${encodeURIComponent(safeFileName(displayTitle(state.pages[other]!)))}.html`
        : null,
    assetPath: (fileId) => pictures.get(fileId) ?? '',
    renderMath: renderMathHtml,
    renderIcon,
    toFile: true,
  });
  const title = displayTitle(page);
  let styles = '';
  if (usesMath(body)) {
    const fonts = await mathFonts();
    styles = mathStyles(
      (name) => `data:font/woff2;base64,${bytesToBase64(fonts.get(name) ?? new Uint8Array())}`,
    );
  }
  const html = standalonePage(title, body, {
    font: getPreferences().font,
    icon: page.icon,
    renderIcon,
    styles,
  });
  saveFile(`${safeFileName(title)}.html`, html, 'text/html;charset=utf-8');
}

// a page as a word document. pictures go in at their size, those word can't show are turned into pngs
export async function exportPageDocx(id: PageId): Promise<void> {
  commitEditors();
  const state = getState();
  const page = state.pages[id];
  const doc = state.docs[id];
  if (!page || !doc) return;
  if (page.encrypted) {
    toast(t('toasts.encryptedNotExported'), { tone: 'error' });
    return;
  }
  const pictures = new Map<string, DocxPicture>();
  for (const fileId of fileIdsInDoc(doc)) {
    const file = await getSession().getFile(fileId);
    if (!file || !file.meta.type.startsWith('image/')) continue;
    try {
      const blob = new Blob([file.data], { type: file.meta.type });
      const bitmap = await createImageBitmap(blob);
      const { width, height } = bitmap;
      const kind = /png|jpe?g|gif/.exec(file.meta.type)?.[0];
      let data = new Uint8Array(file.data);
      let extension: DocxPicture['extension'] =
        kind === 'jpg' || kind === 'jpeg' ? 'jpeg' : kind === 'gif' ? 'gif' : 'png';
      if (!kind) {
        // webp, svg and the like become a png word can show
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
        const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (!png) continue;
        data = new Uint8Array(await png.arrayBuffer());
        extension = 'png';
      }
      bitmap.close();
      pictures.set(fileId, { data, extension, width, height });
    } catch {
      // a picture that can't be read is left out
    }
  }
  const title = displayTitle(page);
  const files = docToDocx(doc, {
    title,
    picture: (fileId) => pictures.get(fileId) ?? null,
    titleOf: (other) => (state.pages[other] ? displayTitle(state.pages[other]!) : null),
  });
  const entries: Record<string, Uint8Array> = {};
  for (const [path, content] of Object.entries(files))
    entries[path] = typeof content === 'string' ? strToU8(content) : content;
  saveFile(
    `${safeFileName(title)}.docx`,
    zipBytes(entries),
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  );
}

// the open page exactly as it looks, through the system's pdf printer
export async function exportPagePdf(id: PageId): Promise<void> {
  commitEditors();
  const page = getState().pages[id];
  if (!page || !desktop) return;
  const showing = panesShowing((route) => route.name === 'page' && route.id === id);
  if (showing.length === 0) openPage(id);
  // pictures and diagrams get a moment to finish drawing
  await new Promise((resolve) => setTimeout(resolve, 400));
  // a split tab prints only the side with the page on it
  const pane = showing[0] ?? (getTabs().pane === 'side' ? 'side' : 'main');
  const root = document.documentElement;
  root.dataset.printPane = pane;
  root.classList.add('is-printing');
  // paper is white, so a dark theme prints in the light one, with dark text
  const theme = root.dataset.theme;
  const scheme = root.style.colorScheme;
  root.dataset.theme = 'light';
  root.style.colorScheme = 'light';
  // nothing selected or focused shows up on paper
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  window.getSelection()?.removeAllRanges();
  // nor the spellchecker's red underlines, which go once spelling is off and come back after
  const checked = Array.from(
    document.querySelectorAll<HTMLElement>('[spellcheck], [contenteditable="true"], input, textarea'),
  ).map((element) => [element, element.getAttribute('spellcheck')] as const);
  const spelling = root.spellcheck;
  root.spellcheck = false;
  for (const [element] of checked) element.spellcheck = false;
  // the page's title names the pdf itself, its bookmarks are the headings under it
  const titles = document.querySelectorAll('.page-title-heading');
  for (const title of titles) title.setAttribute('role', 'presentation');
  const windowTitle = document.title;
  document.title = displayTitle(page);
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  try {
    const result = await desktop.exportPdf(displayTitle(page));
    if (result.ok) toast(t('toasts.pdfSaved', { filename: result.path.split(/[\\/]/).pop() ?? 'PDF' }));
    else if (result.error) toast(t('toasts.pdfExportFailed', { error: result.error }), { tone: 'error' });
  } finally {
    root.classList.remove('is-printing');
    delete root.dataset.printPane;
    document.title = windowTitle;
    for (const title of titles) title.removeAttribute('role');
    root.spellcheck = spelling;
    for (const [element, was] of checked) {
      if (was === null) element.removeAttribute('spellcheck');
      else element.setAttribute('spellcheck', was);
    }
    if (theme) root.dataset.theme = theme;
    root.style.colorScheme = scheme;
  }
}

async function backupFiles(includeAttachments = true): Promise<BackupFile[]> {
  if (!includeAttachments) return [];
  const state = getState();
  const ids = referencedFileIds(state);
  for (const snapshot of await getSession().allSnapshots()) {
    const page = state.pages[snapshot.pageId];
    const database = page ? findDatabaseOf(state, page)?.database : null;
    for (const fileId of [
      ...fileIdsInDoc(snapshot.doc),
      ...fileIdsInProperties(snapshot.properties, database),
    ])
      ids.add(fileId);
  }
  const files: BackupFile[] = [];
  for (const id of ids) {
    const file = await getSession().getFile(id);
    if (file) files.push({ ...file.meta, data: bytesToBase64(new Uint8Array(file.data)) });
  }
  return files;
}

async function backupJson(includeAttachments = true): Promise<string> {
  commitEditors();
  await getSession().flush();
  return JSON.stringify(createBackup(getState(), new Date(), await backupFiles(includeAttachments)));
}

export async function exportBackup(): Promise<void> {
  try {
    saveFile(`morrow-backup-${stamp()}.json`, await backupJson(), 'application/json');
    toast(t('toasts.backupSaved'));
  } catch (error) {
    toast(t('toasts.backupFailed', { error: message(error) }), { tone: 'error' });
  }
}

export async function exportAllMarkdown(): Promise<void> {
  commitEditors();
  const { files, attachments } = workspaceMarkdownFiles(getState(), await fileIndex());
  if (files.length === 0) {
    toast(t('toasts.noPagesToExport'));
    return;
  }
  const entries: Record<string, Uint8Array> = {};
  for (const file of files) entries[`Morrow/${file.path}`] = strToU8(file.content);
  await zipAttachments(attachments, entries, 'Morrow/');
  saveFile(`morrow-markdown-${stamp()}.zip`, zipBytes(entries), 'application/zip');
}

// a folder of plain html pages to put on any web host, a free alternative to paid publishing services
export async function publishSite(rootId: PageId | null = null): Promise<void> {
  commitEditors();
  const state = getState();
  const root = rootId ? state.pages[rootId] : undefined;
  const location = getSession().location;
  const title = root
    ? displayTitle(root)
    : location
      ? (location.split(/[\\/]/).filter(Boolean).pop() ?? 'Morrow')
      : 'Morrow';
  try {
    const shown = (root ? [root, ...descendantsOf(state.pages, root.id)] : livePages(state.pages)).filter(
      (page) => !page.encrypted,
    );
    const renderIcon = await drawIcons(
      shown.flatMap((page) => [page.icon, ...iconsInDoc(state.docs[page.id])]),
    );
    const site = buildSite(state, {
      font: getPreferences().font,
      rootId,
      title,
      renderMath: renderMathHtml,
      renderIcon,
    });
    const folder = safeFileName(title);
    const entries: Record<string, Uint8Array> = {};
    // formulas bring katex's stylesheet into the site's, and its fonts beside it
    if (site.files.some((file) => usesMath(file.content))) {
      const style = site.files.find((file) => file.path === 'style.css')!;
      style.content += mathStyles((name) => `katex/${name}`);
      for (const [name, bytes] of await mathFonts()) entries[`${folder}/katex/${name}`] = bytes;
    }
    for (const file of site.files) entries[`${folder}/${file.path}`] = strToU8(file.content);
    for (const [fileId, path] of site.assets) {
      const file = await getSession().getFile(fileId);
      if (file) entries[`${folder}/${path}`] = new Uint8Array(file.data);
    }
    saveFile(`${folder}-website-${stamp()}.zip`, zipBytes(entries), 'application/zip');
    const pages = site.files.filter((file) => file.path.endsWith('.html')).length;
    toast(
      pages === 1 ? t('toasts.websiteCreatedSingle') : t('toasts.websiteCreatedPlural', { count: pages }),
      { durationMs: 10_000 },
    );
  } catch (error) {
    toast(t('toasts.websiteFailed', { error: message(error) }), { tone: 'error' });
  }
}

const MAX_IMPORT_BYTES = 500 * 1024 * 1024;

// notion exports sometimes wrap their parts in further zips
function unzipAll(data: Uint8Array, depth = 0): ArchiveEntry[] {
  const entries: ArchiveEntry[] = [];
  for (const [path, bytes] of Object.entries(unzipSync(data))) {
    if (path.endsWith('/')) continue;
    if (/\.zip$/i.test(path) && depth < 2) entries.push(...unzipAll(bytes, depth + 1));
    else entries.push({ path, data: bytes });
  }
  return entries;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}

// a csv has at most this many of its lines read, so a huge file can't stall the app
const MAX_CSV_ROWS = 5000;

// a picked csv's header and lines, or null once a toast has said why there is nothing to read
async function readCsvFile(
  file: File,
): Promise<{ fileName: string; header: string[]; rows: string[][]; dropped: number } | null> {
  if (file.size > MAX_IMPORT_BYTES) {
    toast(t('toasts.importTooLarge'), { tone: 'error' });
    return null;
  }
  const [header, ...body] = parseCsv(await file.text());
  if (!header || body.length === 0) {
    toast(t('toasts.csvEmpty'), { tone: 'error' });
    return null;
  }
  return {
    fileName: file.name,
    header,
    rows: body.slice(0, MAX_CSV_ROWS),
    dropped: Math.max(0, body.length - MAX_CSV_ROWS),
  };
}

// the rows of a csv added to a database, once its columns are mapped to the database's properties
export async function importCsvIntoDatabase(dbId: PageId): Promise<void> {
  const page = getState().pages[dbId];
  if (page?.kind !== 'database' || !page.database) return;
  const [file] = await pickFiles('.csv,text/csv', false);
  if (!file) return;
  const csv = await readCsvFile(file);
  if (csv) openDialog({ kind: 'csv', ...csv, into: { dbId } });
}

// the mapped rows of a csv added to a database. with matchByName a line naming a row the database has fills
// that row instead, and a cell left empty keeps what the row had
export function mergeCsvIntoDatabase(
  dbId: PageId,
  header: string[],
  rows: string[][],
  mapping: CsvTarget[],
  matchByName: boolean,
): boolean {
  const state = getState();
  const page = state.pages[dbId];
  if (page?.kind !== 'database' || !page.database) return false;
  const merged = applyCsvMapping(
    page.database,
    header,
    rows,
    mapping,
    newId,
    matchByName ? rowsOf(state, dbId) : [],
  );
  const now = Date.now();
  const last = childrenOf(state.pages, dbId).length;
  const updates = merged.updates.filter((update) => Object.keys(update.values).length > 0);
  // the database's file is only written when a column added a property or an option to it
  const grew = JSON.stringify(merged.database) !== JSON.stringify(page.database);
  const commands: Command[] = [
    ...(grew ? [{ type: 'database.set', id: dbId, database: merged.database, now } as const] : []),
    ...merged.rows.map((row, index): Command => ({
      type: 'page.create',
      id: newId(),
      parentId: dbId,
      now,
      title: row.title,
      properties: row.values,
      index: last + index,
    })),
    ...updates.map((update): Command => ({
      type: 'page.setProperties',
      id: update.id,
      values: update.values,
      now,
    })),
  ];
  // lines that only name rows already holding what they say change nothing, not even the undo history
  if (commands.length > 0 && !runAll(commands).ok) return false;
  const database = displayTitle(page);
  toast(
    merged.updates.length
      ? t('toasts.csvMerged', { added: merged.rows.length, updated: updates.length, database })
      : t('toasts.csvImported', { count: merged.rows.length, database }),
  );
  return true;
}

// a csv as a database of its own under parentId, named after its file, its columns mapped to new properties
export function importCsvAsDatabase(
  parentId: PageId | null,
  title: string,
  header: string[],
  rows: string[][],
  mapping: CsvTarget[],
): PageId | null {
  const made = databaseFromCsv(header, rows, mapping, newId);
  const id = newId();
  const now = Date.now();
  const result = runAll([
    {
      type: 'page.create',
      id,
      parentId,
      now,
      title,
      kind: 'database',
      database: made.database,
      index: childrenOf(getState().pages, parentId).length,
    },
    ...made.rows.map((row, index): Command => ({
      type: 'page.create',
      id: newId(),
      parentId: id,
      now,
      title: row.title,
      properties: row.values,
      index,
    })),
  ]);
  if (!result.ok) return null;
  expandPage(parentId);
  openPage(id);
  toast(t('toasts.csvImported', { count: made.rows.length, database: displayTitle({ title }) }));
  return id;
}

export async function importMarkdown(parentId: PageId | null = null): Promise<void> {
  const picked = await pickFiles(
    '.md,.markdown,.mdown,.txt,.html,.htm,.csv,.pdf,.zip,text/markdown,text/plain,text/html,text/csv,application/pdf,application/zip',
    true,
  );
  if (picked.length === 0) return;
  // a csv picked on its own has its columns mapped first, a csv in a folder or an archive comes in as it is
  if (picked.length === 1 && /\.csv$/i.test(picked[0]!.name)) {
    const csv = await readCsvFile(picked[0]!);
    if (csv) openDialog({ kind: 'csv', ...csv, into: { parentId } });
    return;
  }
  const tooLarge = picked.filter((file) => file.size > MAX_IMPORT_BYTES);
  const files = picked.filter((file) => file.size <= MAX_IMPORT_BYTES);
  try {
    const entries: ArchiveEntry[] = [];
    const texts: Array<{ name: string; text: string }> = [];
    for (const file of files) {
      if (/\.zip$/i.test(file.name)) entries.push(...unzipAll(new Uint8Array(await file.arrayBuffer())));
      // a csv becomes a database with a row for each line, the way notion's csv export does
      else if (/\.csv$/i.test(file.name))
        entries.push({ path: file.name, data: new Uint8Array(await file.arrayBuffer()) });
      // a pdf becomes a page of its words, its headings, paragraphs and lists as they look
      else if (/\.pdf$/i.test(file.name)) {
        const { pdfToMarkdown } = await import('./pdfImport');
        const title = file.name.replace(/\.pdf$/i, '');
        texts.push({
          name: `${title}.md`,
          text: `# ${title}\n\n${await pdfToMarkdown(new Uint8Array(await file.arrayBuffer()))}`,
        });
      }
      // html pages come in as the markdown they say, named the same
      else if (/\.html?$/i.test(file.name))
        texts.push({
          name: file.name.replace(/\.html?$/i, '.md'),
          text: htmlFileToMarkdown(await file.text(), file.name.replace(/\.html?$/i, '')),
        });
      else texts.push({ name: file.name, text: await file.text() });
    }
    // html pages in a zip, such as notion's html export, are read as markdown beside the files they use
    for (const [index, entry] of entries.entries()) {
      if (!/\.html?$/i.test(entry.path)) continue;
      const name = entry.path
        .split('/')
        .pop()!
        .replace(/\.html?$/i, '');
      entries[index] = {
        path: entry.path.replace(/\.html?$/i, '.md'),
        data: strToU8(htmlFileToMarkdown(strFromU8(entry.data), name)),
      };
    }
    if (entries.length === 0 && texts.length === 0) throw new Error(t('toasts.importTooLarge'));
    const state = getState();
    const now = Date.now();
    const archive = entries.length ? planArchiveImport(state, entries, parentId, newId, now) : null;
    const loose = texts.length ? planMarkdownImport(state, texts, parentId, newId, now) : null;
    // attachments are saved first so no imported page points at a file that is not stored
    const fileIds = new Map<string, string>();
    if (archive && archive.files.length > 0) {
      const stored = await getSession().addFiles(
        archive.files.map((file) => ({ meta: file.meta, data: file.data.slice().buffer as ArrayBuffer })),
      );
      if (!stored.ok) throw new Error(stored.error);
      archive.files.forEach((file, index) => fileIds.set(file.meta.id, stored.value[index]!.id));
    }
    const pages = [...(archive?.pages ?? []), ...(loose?.pages ?? [])];
    if (pages.length === 0) throw new Error(t('toasts.noMarkdownFound'));
    const docs = Object.fromEntries(
      Object.entries({ ...archive?.docs, ...loose?.docs }).map(([id, doc]) => [
        id,
        remapFileIds(doc, fileIds),
      ]),
    );
    const result = run({ type: 'pages.insert', pages, docs });
    if (!result.ok) return;
    expandPage(parentId);
    const notes = [
      tooLarge.length ? `${plural(tooLarge.length, 'file')} too large` : '',
      archive?.files.length ? plural(archive.files.length, 'attachment') : '',
      ...(archive?.problems ?? []),
    ].filter(Boolean);
    const notesStr = notes.length ? ` (${notes.join(', ')})` : '';
    toast(
      pages.length === 1
        ? t('toasts.importedSingle', { notes: notesStr })
        : t('toasts.importedPlural', { count: pages.length, notes: notesStr }),
    );
    const top = pages.filter((page) => page.parentId === parentId);
    if (top.length === 1) openPage(top[0]!.id);
  } catch (error) {
    toast(t('toasts.importFailed', { error: message(error) }), { tone: 'error' });
  }
}

export async function restoreBackup(): Promise<void> {
  const [file] = await pickFiles('.json,application/json', false);
  if (!file) return;
  try {
    const parsed = parseBackup(await file.text());
    if (!parsed.ok) {
      toast(parsed.error, { tone: 'error' });
      return;
    }
    const plan = planRestore(getState(), parsed.value, newId);
    const existing = new Set((await getSession().listFiles()).map((meta) => meta.id));
    const missing = parsed.value.files.filter((backupFile) => !existing.has(backupFile.id));
    if (plan.pages.length === 0 && missing.length === 0) {
      toast(t('toasts.backupAlreadyPresent'));
      return;
    }
    // files go first, so no restored page ever points at something that is not saved yet
    const fileIds = new Map<string, string>();
    if (missing.length > 0) {
      const stored = await getSession().addFiles(
        missing.map(({ data, ...meta }) => ({ meta, data: base64ToBytes(data).buffer as ArrayBuffer })),
      );
      if (!stored.ok) throw new Error(stored.error);
      missing.forEach((backupFile, index) => fileIds.set(backupFile.id, stored.value[index]!.id));
    }
    if (plan.pages.length > 0) {
      const docs = Object.fromEntries(
        Object.entries(plan.docs).map(([id, doc]) => [id, remapFileIds(doc, fileIds)]),
      );
      const pages = withRestoredFiles(plan.pages, getState(), fileIds);
      const result = run({ type: 'pages.insert', pages, docs });
      if (!result.ok) return;
    }
    const notes = [
      plan.skipped ? t('toasts.alreadyPresent', { count: plan.skipped }) : '',
      plan.problems.length ? t('toasts.couldNotRead', { count: plan.problems.length }) : '',
    ].filter(Boolean);
    const notesStr = notes.length ? ` (${notes.join(', ')})` : '';
    toast(
      plan.pages.length === 1
        ? t('toasts.restoredBackupSingle', { notes: notesStr })
        : t('toasts.restoredBackupPlural', { count: plan.pages.length, notes: notesStr }),
    );
  } catch (error) {
    toast(t('toasts.restoreFailed', { error: message(error) }), { tone: 'error' });
  }
}

// files nothing points at any more, not pages, not the trash, not page history
export async function unusedFiles(): Promise<FileMeta[]> {
  const used = await usedFileIds();
  return (await getSession().listFiles()).filter((file) => !used.has(file.id));
}

export async function deleteUnusedFiles(): Promise<void> {
  const unused = await unusedFiles();
  if (unused.length === 0) {
    toast(t('toasts.noUnusedFiles'));
    return;
  }
  await getSession().deleteFiles(unused.map((file) => file.id));
  toast(
    unused.length === 1
      ? t('toasts.removedUnusedFilesSingle')
      : t('toasts.removedUnusedFilesPlural', { count: unused.length }),
  );
}

export async function restoreVersion(snapshot: Snapshot): Promise<boolean> {
  commitEditors();
  const result = await getSession().restoreSnapshot(snapshot);
  if (!result.ok) {
    toast(result.error, { tone: 'error' });
    return false;
  }
  toast(t('toasts.versionRestored'));
  return true;
}

let lastAutoBackup = 0;

// desktop only, keeps rolling json copies next to the app data
export async function writeAutoBackup(force = false): Promise<void> {
  if (!desktop) return;
  const state = getState();
  const latest = Math.max(0, ...Object.values(state.pages).map((page) => page.updatedAt));
  if (!force && latest <= lastAutoBackup) return;
  try {
    // files in a vault are already on disk as they are, automatic backups only need the pages
    const result = await desktop.writeAutoBackup(await backupJson(getSession().location === null));
    if (result.ok) lastAutoBackup = latest;
    else toast(t('toasts.autoBackupFailed', { error: result.error }), { tone: 'error' });
  } catch (error) {
    toast(t('toasts.autoBackupFailed', { error: message(error) }), { tone: 'error' });
  }
}
