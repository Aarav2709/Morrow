import { Editor, Extension } from '@tiptap/core';
import type { JSONContent } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import type { Node as ProseNode, Slice } from '@tiptap/pm/model';
import { EditorContent } from '@tiptap/react';
import katex from 'katex';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { docToMarkdown } from '../../core/markdown/serialize';
import { docToHtml } from '../../core/site';
import { displayTitle } from '../../core/model';
import { linkedView } from '../../core/database';
import { newId } from '../platform/files';
import { updateDatabase } from '../components/database/data';
import type { DocNode, PageId } from '../../core/model';
import { findPagesByTitle, foldText, pageIdByTitle, resolveLinkTarget } from '../../core/search';
import { ancestorsOf, isEffectivelyTrashed, livePages } from '../../core/tree';
import { dateKey, parseDateKey } from '../../core/daily';
import {
  Bell,
  BellOff,
  CalendarCog,
  CalendarDays,
  CalendarRange,
  CalendarX,
  Clock,
  Link2,
} from 'lucide-react';
import { MonthPickerPopover } from '../components/MonthPicker';
import { CropDialog } from './CropDialog';
import { ButtonBlockSettings, runButtonBlock } from './ButtonBlock';
import { SearchPicker } from '../components/SearchPicker';
import type { PickerOption } from '../components/SearchPicker';
import { CODE_LANGUAGES, codeLanguageName, setCodeLanguage } from './Extras';
import { Lightbox, picturesIn } from './Lightbox';
import type { LightboxPicture } from './Lightbox';
import { SyncedBlock } from './SyncedBlock';
import { pastesWordsOnly } from './clipboard';
import { keepsPicked, rightClickOn, TextMenu } from './TextMenu';
import type { TextMenuRequest } from './TextMenu';
import { usePreferences } from '../platform/preferences';
import { Menu } from '../components/Menu';
import type { MenuEntry } from '../components/Menu';
import { dateLocale, getLocale, t, tp } from '../i18n';
import { addReminder, remindersFor, removeReminders } from '../reminders';
import { toast } from '../ui';
import { Popover } from '../components/Popover';
import { createPage, openToday } from '../operations';
import { navigate, openPage } from '../router';
import { setUi } from '../ui';
import { targetPane, usePane } from '../tabs';
import { blockText, getSession, getState, run } from '../workspace';
import type { BlockMenuRequest } from './BlockHandle';
import { registerCommit, setFocusedEditor } from './commits';
import { revealAt } from './Blocks';
import { linkedBlockIds, pageHref, pageIdFromHref } from '../../core/links';
import { openTab } from '../tabs';
import {
  BlockMenu,
  FormattingMenu,
  isCopiedBlockId,
  LinkMenu,
  noteMouseButton,
  openHref,
  TableMenu,
  normalizeHref,
} from './EditorMenus';
import { CommentLayer } from './CommentLayer';
import { FindBar } from './FindBar';
import { useHasWritingBar, WritingBar } from './WritingBar';
import { setEditable } from './editable';
import { createExtensions } from './extensions';
import { clearHostPage, setHostPage } from './hostPage';
import { OwnKeys } from './OwnKeys';
import type { LiveEmbed } from './PageLink';
import { anchorSlice, isBlockAnchor } from '../../core/anchors';

interface Props {
  pageId: PageId;
  doc: DocNode;
  editable: boolean;
  find: string | null;
  // a heading or ^block id to scroll to once the page opens
  anchor?: string | null;
  // leaves the page's text for its title, with any text the first line hands up to it
  onExitTop: (text?: string) => void;
  onDirty: (dirty: boolean) => void;
  onReady?: (editor: Editor) => void;
  // escape, when nothing on the page had a use for it
  onEscape?: () => void;
  // one of several pages in view, such as a card on a canvas, where a key is only for the one being written in
  embedded?: boolean;
}

const COMMIT_DELAY_MS = 250;

import { viewName } from '../i18n/labels';
const EmbeddedDatabase = lazy(() =>
  import('../components/database/EmbeddedDatabase').then((module) => ({ default: module.EmbeddedDatabase })),
);

const EmbeddedCanvas = lazy(() =>
  import('../components/EmbeddedCanvas').then((module) => ({ default: module.EmbeddedCanvas })),
);
const EmbeddedBase = lazy(() =>
  import('../components/bases/BasePage').then((module) => ({ default: module.EmbeddedBase })),
);
const BaseView = lazy(() =>
  import('../components/bases/BaseView').then((module) => ({ default: module.BaseView })),
);

// databases, bases and canvases embed as the real thing, with their views or as a canvas you can draw on
function mountEmbed(
  id: PageId,
  hostId: PageId,
  element: HTMLElement,
  editable: boolean,
  anchor: string | null,
  setAnchor: (anchor: string | null) => void,
): LiveEmbed | null {
  const state = getState();
  const page = state.pages[id];
  if (!page || id === hostId) return null;
  const canvas = page.kind === 'canvas' && !page.encrypted && !isEffectivelyTrashed(state.pages, id);
  const base = page.kind === 'base' && !isEffectivelyTrashed(state.pages, id);
  // a block or a section of an ordinary page is a synced block, edited right where it is shown
  if (!page.database && !canvas && !base) {
    if (!anchor || !editable || page.encrypted || isEffectivelyTrashed(state.pages, id)) return null;
    if (!state.docs[id] || !anchorSlice(state.docs[id]!, anchor)) return null;
    const host = document.createElement('div');
    element.append(host);
    const root = createRoot(host);
    root.render(<SyncedBlock sourceId={id} anchor={anchor} setAnchor={setAnchor} />);
    return { unmount: () => setTimeout(() => root.unmount()) };
  }
  // after # a database names the view to show, anything else is a part of the page shown as text
  const wanted = anchor?.toLowerCase();
  const view = wanted
    ? (page.database?.views.find((item) =>
        [item.name, viewName(item)].some((name) => name.toLowerCase() === wanted),
      ) ?? null)
    : null;
  if (anchor && !view && !base) return null;
  // react gets a box of its own inside the embed, so when the embed is emptied before the deferred unmount
  // below runs, react still finds its nodes where it left them
  const host = document.createElement('div');
  host.style.display = 'contents';
  element.append(host);
  const root = createRoot(host);
  const show = (can: boolean) =>
    root.render(
      <Suspense fallback={null}>
        {page.database ? (
          <EmbeddedDatabase pageId={id} editable={can} viewId={view?.id ?? null} onPickView={setAnchor} />
        ) : base ? (
          <EmbeddedBase pageId={id} self={hostId} editable={can} only={anchor} onPickView={setAnchor} />
        ) : (
          <EmbeddedCanvas pageId={id} editable={can} />
        )}
      </Suspense>,
    );
  show(editable);
  // react cannot unmount a root in the middle of rendering another one
  return { setEditable: show, unmount: () => setTimeout(() => root.unmount()) };
}

// the html of a page shown inside another, never the page itself so embeds cannot loop. with an anchor
// only that heading's section or that block is shown
const embedCache = new WeakMap<object, Map<string, string>>();
function embedHtml(id: PageId, hostId: PageId, anchor: string | null): string | null {
  const state = getState();
  const page = state.pages[id];
  const whole = state.docs[id];
  if (!page || !whole || id === hostId || page.encrypted || isEffectivelyTrashed(state.pages, id))
    return null;
  const byAnchor = embedCache.get(whole) ?? new Map<string, string>();
  embedCache.set(whole, byAnchor);
  const cached = byAnchor.get(anchor ?? '');
  if (cached !== undefined) return cached;
  const doc = anchor ? anchorSlice(whole, anchor) : whole;
  if (!doc) return null;
  const html = docToHtml(doc, {
    href: (target) => (state.pages[target] ? `#/page/${target}` : null),
    assetPath: (fileId) => getSession().fileUrl(fileId) ?? '',
    titleOf: (target) => (state.pages[target] ? displayTitle(state.pages[target]) : null),
    renderMath: (latex, display) =>
      katex.renderToString(latex, { throwOnError: false, displayMode: display }),
  });
  byAnchor.set(anchor ?? '', html);
  return html;
}

// the bases of a page shown inside another, which is there to read, as all of it is
function drawBases(body: HTMLElement, id: PageId): () => void {
  const roots = [...body.querySelectorAll('pre.language-base')].map((text) => {
    const host = document.createElement('div');
    host.className = 'inline-database';
    text.replaceWith(host);
    const root = createRoot(host);
    root.render(
      <Suspense fallback={null}>
        <BaseView source={text.textContent ?? ''} self={id} editable={false} />
      </Suspense>,
    );
    return root;
  });
  return () => setTimeout(() => roots.forEach((root) => root.unmount()));
}

// the editor adds an empty line after a list or table that ends a page, so there is somewhere to type.
// that line is never saved, so on its own it is not an edit
function withoutTrailingEmpty(doc: ProseNode): ProseNode {
  let count = doc.childCount;
  while (
    count > 0 &&
    doc.child(count - 1).type.name === 'paragraph' &&
    doc.child(count - 1).content.size === 0
  )
    count--;
  if (count === doc.childCount) return doc;
  const children: ProseNode[] = [];
  for (let i = 0; i < count; i++) children.push(doc.child(i));
  return doc.copy(Fragment.from(children));
}

function sameContent(editor: Editor, saved: DocNode): boolean {
  try {
    return withoutTrailingEmpty(editor.schema.nodeFromJSON(saved)).eq(withoutTrailingEmpty(editor.state.doc));
  } catch {
    return false;
  }
}

// what other apps get as plain text. words from inside one block copy as they read, more than one block
// copies as markdown, so a list pastes as a list rather than lines with gaps between them
function plainTextOf(slice: Slice): string {
  let node: ProseNode | Fragment = slice.content;
  while (node.childCount === 1 && !node.firstChild!.isTextblock) node = node.firstChild!;
  if (node.childCount === 1 && node.firstChild!.isTextblock) return node.firstChild!.textContent;
  const state = getState();
  return docToMarkdown(
    { type: 'doc', content: (slice.content.toJSON() ?? []) as DocNode[] },
    {
      plain: true,
      titleOf: (id) => (state.pages[id] ? displayTitle(state.pages[id]) : null),
      filePath: (fileId) => fileId,
    },
  ).trimEnd();
}

// a date in a page opens its day's note, or reminds you on that day
function dateMenuEntries(
  pageId: PageId,
  date: Date,
  scheduled: string | null,
  pickTime: () => void,
  pickDate: (() => void) | null,
  repeat: string | null = null,
  end: { key: string | null; pick: () => void; remove: () => void } | null = null,
): MenuEntry[] {
  const key = dateKey(date);
  const set = remindersFor(pageId, key)[0];
  const time = (hour: number, minute = 0) =>
    new Date(2000, 0, 1, hour, minute).toLocaleTimeString(dateLocale(), {
      hour: 'numeric',
      minute: '2-digit',
    });
  const hours = [9, 13, 18].filter(
    (hour) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour).getTime() > Date.now(),
  );
  const setAt = set ? new Date(set.at) : null;
  // a time written with the date, @today 17:05, is offered first
  const [scheduledHour, scheduledMinute] = scheduled ? scheduled.split(':').map(Number) : [];
  const scheduledAt =
    scheduled && scheduledHour !== undefined
      ? new Date(date.getFullYear(), date.getMonth(), date.getDate(), scheduledHour, scheduledMinute ?? 0)
      : null;
  const atScheduled =
    !!setAt &&
    !!scheduledAt &&
    setAt.getHours() === scheduledAt.getHours() &&
    setAt.getMinutes() === scheduledAt.getMinutes();
  const custom =
    setAt && !atScheduled && (setAt.getMinutes() !== 0 || ![9, 13, 18].includes(setAt.getHours()));
  const endOfDay = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59).getTime();
  return [
    {
      label: t('reminders.openNote'),
      icon: CalendarDays,
      onSelect: () => openToday(date),
    },
    ...(pickDate ? [{ label: t('reminders.changeDate'), icon: CalendarCog, onSelect: pickDate }] : []),
    ...(end
      ? [
          {
            label: end.key
              ? t('reminders.changeEnd', {
                  date:
                    parseDateKey(end.key)?.toLocaleDateString(dateLocale(), { dateStyle: 'medium' }) ??
                    end.key,
                })
              : t('reminders.addEnd'),
            icon: CalendarRange,
            onSelect: end.pick,
          },
          ...(end.key ? [{ label: t('reminders.removeEnd'), icon: CalendarX, onSelect: end.remove }] : []),
        ]
      : []),
    ...(hours.length || set || endOfDay > Date.now() ? [{ heading: t('reminders.remindMe') }] : []),
    ...(scheduledAt && scheduledAt.getTime() > Date.now()
      ? [
          {
            label: t('reminders.atScheduled', {
              time: time(scheduledAt.getHours(), scheduledAt.getMinutes()),
            }),
            icon: Bell,
            checked: atScheduled,
            onSelect: () => {
              addReminder(pageId, key, scheduledAt.getHours(), scheduledAt.getMinutes(), repeat);
              toast(t('reminders.set', { time: time(scheduledAt.getHours(), scheduledAt.getMinutes()) }));
            },
          },
        ]
      : []),
    ...hours.map((hour) => ({
      label: t('reminders.atHour', { time: time(hour) }),
      icon: Bell,
      checked: !!setAt && !atScheduled && setAt.getHours() === hour && setAt.getMinutes() === 0,
      onSelect: () => {
        addReminder(pageId, key, hour, 0, repeat);
        toast(t('reminders.set', { time: time(hour) }));
      },
    })),
    ...(custom && setAt
      ? [
          {
            label: t('reminders.atHour', { time: time(setAt.getHours(), setAt.getMinutes()) }),
            icon: Bell,
            checked: true,
            onSelect: () => {},
          },
        ]
      : []),
    ...(endOfDay > Date.now() ? [{ label: t('reminders.otherTime'), icon: Clock, onSelect: pickTime }] : []),
    ...(set
      ? [{ label: t('reminders.remove'), icon: BellOff, onSelect: () => removeReminders(pageId, key) }]
      : []),
  ];
}

// the date a menu was opened on, as it is in the page, and where
function mentionAt(editor: Editor, element: HTMLElement): { pos: number; node: ProseNode } | null {
  if (editor.isDestroyed || !element.isConnected) return null;
  try {
    const pos = editor.view.posAtDOM(element, 0);
    for (const at of [pos, pos - 1]) {
      const node = at >= 0 ? editor.state.doc.nodeAt(at) : null;
      if (node?.type.name === 'dateMention') return { pos: at, node };
    }
  } catch {
    // no longer in the page
  }
  return null;
}

// how the date a menu was opened on repeats, read from it in the page
function repeatOfMention(editor: Editor, element: HTMLElement): string | null {
  const repeat = mentionAt(editor, element)?.node.attrs.repeat;
  return typeof repeat === 'string' ? repeat : null;
}

function endOfMention(editor: Editor, element: HTMLElement): string | null {
  const end = mentionAt(editor, element)?.node.attrs.end;
  return typeof end === 'string' ? end : null;
}

// a date written in the page moves to another day, its time of day kept. one that runs until a later day
// keeps running as long
function moveDateMention(editor: Editor, element: HTMLElement, key: string): void {
  const found = mentionAt(editor, element);
  if (!found) return;
  const { date, end } = found.node.attrs as { date: string; end: string | null };
  const from = parseDateKey(date);
  const to = parseDateKey(key);
  let movedEnd = end;
  if (end && from && to) {
    const until = parseDateKey(end)!;
    movedEnd = dateKey(
      new Date(
        to.getFullYear(),
        to.getMonth(),
        to.getDate() + Math.round((until.getTime() - from.getTime()) / 86_400_000),
      ),
    );
  }
  editor.view.dispatch(
    editor.state.tr.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, date: key, end: movedEnd }),
  );
}

// the day a date in the page runs until, or none. a day before it starts makes that day the start
function setMentionEnd(editor: Editor, element: HTMLElement, key: string | null): void {
  const found = mentionAt(editor, element);
  if (!found) return;
  const start = String(found.node.attrs.date);
  const attrs =
    key === null || key === start
      ? { end: null, endTime: null }
      : key < start
        ? { date: key, end: start }
        : { end: key };
  editor.view.dispatch(
    editor.state.tr.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, ...attrs }),
  );
}

// a reminder at a time of your own, typed or picked, on the date's day
function ReminderTime({
  pageId,
  date,
  anchor,
  onClose,
}: {
  pageId: PageId;
  date: Date;
  anchor: HTMLElement;
  onClose: () => void;
}) {
  const [value, setValue] = useState(() => {
    const soon = new Date(Date.now() + 60 * 60 * 1000);
    return `${String(soon.getHours()).padStart(2, '0')}:00`;
  });
  const save = () => {
    const [hour, minute] = value.split(':').map(Number);
    if (hour === undefined || minute === undefined || Number.isNaN(hour) || Number.isNaN(minute)) return;
    const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute);
    if (at.getTime() <= Date.now()) {
      toast(t('reminders.inThePast'), { tone: 'error' });
      return;
    }
    addReminder(pageId, dateKey(date), hour, minute);
    toast(
      t('reminders.set', {
        time: at.toLocaleTimeString(dateLocale(), { hour: 'numeric', minute: '2-digit' }),
      }),
    );
    onClose();
  };
  return (
    <Popover anchor={anchor} onClose={onClose} label={t('reminders.otherTime')} className="reminder-time">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <input
          type="time"
          className="text-input small"
          data-autofocus
          aria-label={t('reminders.otherTime')}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        <button type="submit" className="button small primary">
          {t('reminders.remind')}
        </button>
      </form>
    </Popover>
  );
}

// a ^id nothing links to any more goes as the page is saved, unless its link was just copied and waits to
// be pasted. it isn't an undo step
function dropUnlinkedBlockIds(editor: Editor, pageId: PageId): void {
  const { tr, doc } = editor.state;
  let linked: Set<string> | null = null;
  doc.descendants((node, pos) => {
    const id = node.attrs.blockId;
    if (typeof id !== 'string' || !id) return true;
    linked ??= linkedBlockIds(getState(), pageId);
    if (!linked.has(id) && !isCopiedBlockId(id))
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, blockId: null });
    return true;
  });
  if (tr.docChanged) editor.view.dispatch(tr.setMeta('addToHistory', false));
}

// keeps one editor instance per page and writes changes back through commands
// editors that opened at a block, a heading or a match, rather than where the page was last left
const openedAtPlace = new WeakSet<Editor>();
export function opensAtPlace(editor: Editor): boolean {
  return openedAtPlace.has(editor);
}

// scrolls a block to the middle of the page and keeps it there for a moment, as pictures and embeds above it
// load and push it down. scrolling, a click or a key lets go at once
// the block is looked up again each time, as a page that has just opened draws its blocks again once its
// content comes in, and the first ones are thrown away
function holdInView(locate: () => HTMLElement | null, onShown?: (dom: HTMLElement) => void): void {
  let scroller: Element | null = null;
  let shown: HTMLElement | null = null;
  let frames = 0;
  let waiting = 0;
  let stopped = false;
  const stop = () => {
    stopped = true;
    for (const type of ['wheel', 'pointerdown', 'keydown', 'touchstart'])
      scroller?.removeEventListener(type, stop);
  };
  let last = Number.NaN;
  const step = () => {
    if (stopped) return;
    const dom = locate();
    // a page opened from a link is made before it is put on screen, so its block waits to be there
    if (!dom?.isConnected) {
      if (++waiting < 90) requestAnimationFrame(step);
      else stop();
      return;
    }
    if (!scroller) {
      scroller = dom.closest<HTMLElement>('.page-scroll') ?? document.scrollingElement;
      for (const type of ['wheel', 'pointerdown', 'keydown', 'touchstart'])
        scroller?.addEventListener(type, stop, { passive: true, once: true });
    }
    if (dom !== shown) {
      shown = dom;
      last = Number.NaN;
      onShown?.(dom);
    }
    const top = dom.getBoundingClientRect().top;
    // the first time, and again whenever pictures above it push it down
    if (Number.isNaN(last) || Math.abs(top - last) > 1) dom.scrollIntoView({ block: 'center' });
    last = dom.getBoundingClientRect().top;
    if (++frames < 90) requestAnimationFrame(step);
    else stop();
  };
  step();
}

// a web address typed into the list of pages is a link itself
function typedLink(query: string): PickerOption | null {
  if (!/^(https?:\/\/|mailto:)\S|^[^\s/]+\.[a-z]{2,}(\/\S*)?$/i.test(query)) return null;
  const href = normalizeHref(query);
  return href ? { value: href, label: href, icon: Link2 } : null;
}

export function PageEditor({
  pageId,
  doc,
  editable,
  find,
  anchor,
  onExitTop,
  onDirty,
  onReady,
  onEscape,
  embedded = false,
}: Props) {
  const [editor, setEditor] = useState<Editor | null>(null);
  const [blockMenu, setBlockMenu] = useState<BlockMenuRequest | null>(null);
  const [textMenu, setTextMenu] = useState<TextMenuRequest | null>(null);
  // the blocks a menu was opened for can be deleted from the keyboard while it is open, then it closes
  const menuOpen = blockMenu !== null || textMenu !== null;
  useEffect(() => {
    if (!editor || !menuOpen) return;
    const close = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (!transaction.docChanged) return;
      setBlockMenu(null);
      setTextMenu(null);
    };
    editor.on('transaction', close);
    return () => {
      editor.off('transaction', close);
    };
  }, [editor, menuOpen]);
  const [dateMenu, setDateMenu] = useState<{
    date: Date;
    anchor: HTMLElement;
    time: string | null;
  } | null>(null);
  const [timePicker, setTimePicker] = useState<{ date: Date; anchor: HTMLElement } | null>(null);
  const [datePicker, setDatePicker] = useState<{ date: Date; anchor: HTMLElement } | null>(null);
  const [endPicker, setEndPicker] = useState<{ date: Date; anchor: HTMLElement } | null>(null);
  const [cropping, setCropping] = useState<number | null>(null);
  const [viewing, setViewing] = useState<{ pictures: LightboxPicture[]; start: number } | null>(null);
  // how many words and characters are selected, shown in the corner while there are some
  const [selected, setSelected] = useState<{ words: number; characters: number } | null>(null);
  const countsSelection = usePreferences().selectionCount;
  const hasWritingBar = useHasWritingBar();
  // /linked view asks which database to show a view of
  const [pictureLink, setPictureLink] = useState<{ pos: number; rect: DOMRect } | null>(null);
  const linkablePages = useMemo(
    () =>
      pictureLink
        ? livePages(getState().pages)
            .map((page) => ({ value: pageHref(page.id), label: displayTitle(page) }))
            .sort((a, b) => a.label.localeCompare(b.label))
        : [],
    [pictureLink],
  );
  const [databasePicker, setDatabasePicker] = useState<{ pos: number; rect: DOMRect } | null>(null);
  const [languagePicker, setLanguagePicker] = useState<{
    pos: number;
    anchor: HTMLElement;
    language: string;
  } | null>(null);
  // a button block's gear opens its steps beside it
  const [buttonSettings, setButtonSettings] = useState<{ pos: number; anchor: HTMLElement } | null>(null);
  // the find bar opens with the words picked on the page, n changes so pressing it again refills it
  const [finding, setFinding] = useState<{ text: string; n: number } | null>(null);
  const pane = usePane();
  const committed = useRef<DocNode>(doc);
  // the editor that already holds its page
  const filled = useRef<Editor | null>(null);
  const callbacks = useRef({ onExitTop, onDirty, onReady, onEscape });
  useEffect(() => {
    callbacks.current = { onExitTop, onDirty, onReady, onEscape };
  });

  useEffect(() => {
    let dirty = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // what this page holds as the editor is made, the editor is filled with it once it is in the window
    committed.current = doc;

    const commit = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (!dirty || instance.isDestroyed) return;
      dropUnlinkedBlockIds(instance, pageId);
      if (timer) clearTimeout(timer);
      timer = null;
      dirty = false;
      callbacks.current.onDirty(false);
      if (sameContent(instance, committed.current)) return;
      const next = instance.getJSON() as DocNode;
      committed.current = next;
      run({ type: 'page.setDoc', id: pageId, doc: next, now: Date.now() });
    };

    const shortcuts = Extension.create({
      name: 'morrowShortcuts',
      addKeyboardShortcuts() {
        return {
          'Mod-k': ({ editor: current }) => {
            if (current.state.selection.empty) return false;
            current.view.dom.dispatchEvent(new Event('morrow:edit-link'));
            return true;
          },
          'Mod-f': () => {
            window.dispatchEvent(new Event('morrow:find'));
            return true;
          },
          // the first press selects the line being written, the next one the whole page
          'Mod-a': ({ editor: current }) => {
            const { selection, doc, tr } = current.state;
            const { $from, $to } = selection;
            if (!$from.parent.isTextblock || !$from.sameParent($to) || $from.parent.content.size === 0)
              return false;
            const start = $from.start();
            const end = $from.end();
            if (selection.from === start && selection.to === end) return false;
            current.view.dispatch(tr.setSelection(TextSelection.create(doc, start, end)));
            return true;
          },
          'Mod-s': () => {
            commit();
            void getSession().flush();
            return true;
          },
          // backspace at the start of the first line goes back up into the title, the way enter there
          // came down. the line goes with it, its words joining the end of the title
          Backspace: ({ editor: current }) => {
            const { selection, doc, tr } = current.state;
            const first = doc.firstChild;
            if (!selection.empty || selection.from !== 1 || first?.type.name !== 'paragraph') return false;
            let plain = true;
            first.forEach((child) => {
              if (!child.isText) plain = false;
            });
            if (!plain) {
              callbacks.current.onExitTop();
              return true;
            }
            current.view.dispatch(tr.delete(0, first.nodeSize));
            callbacks.current.onExitTop(first.textContent);
            return true;
          },
          ArrowUp: ({ editor: current }) => {
            const { selection } = current.state;
            if (!selection.empty || selection.from > 1) return false;
            callbacks.current.onExitTop();
            return true;
          },
        };
      },
    });

    const leaving = Extension.create({
      name: 'leaveWithEscape',
      // after all that escape does on the page, such as closing a list or letting go of picked blocks
      priority: 1,
      addKeyboardShortcuts() {
        return {
          Escape: () => {
            const { onEscape: leave } = callbacks.current;
            leave?.();
            return !!leave;
          },
        };
      },
    });

    const titleOf = (id: PageId) => {
      const pages = getState().pages;
      return pages[id] && !isEffectivelyTrashed(pages, id) ? displayTitle(pages[id]) : null;
    };

    const instance: Editor = new Editor({
      extensions: [
        ...createExtensions({
          getTitle: titleOf,
          getIcon: (id) => getState().pages[id]?.icon ?? null,
          getBlockText: blockText,
          subscribe: (listener) => getSession().subscribe(listener),
          open: (id, target) => openPage(id, null, target),
          findPages: (query) =>
            findPagesByTitle(getState(), query, 8)
              .filter((page) => page.id !== pageId)
              .map((page) => ({
                id: page.id,
                title: displayTitle(page),
                path: ancestorsOf(getState().pages, page.id)
                  .reverse()
                  .map((ancestor) => displayTitle(ancestor))
                  .join(' / '),
              })),
          // a daily note's subpages are out of the tree with the journal, so a page made from a link in
          // one goes where new pages go, where the tree shows it
          createPage: (title) =>
            createPage({
              parentId: getState().pages[pageId]?.dailyDate ? undefined : pageId,
              title,
              open: false,
            }),
          createsSubpage: () => !getState().pages[pageId]?.dailyDate,
          resolveTarget: (target) => resolveLinkTarget(getState(), target),
          // obsidian makes a missing linked page where new notes go, so does morrow
          createFromTarget: (target) => createPage({ title: target.split('/').pop() || target, open: false }),
          openTag: (tag) => navigate({ name: 'tag', tag }),
          renderEmbed: (id, target) => embedHtml(id, pageId, target),
          mountEmbed: (id, element, canEdit, anchor, setAnchor) =>
            mountEmbed(id, pageId, element, canEdit, anchor, setAnchor),
          drawBases,
          createChild: (kind) => createPage({ parentId: pageId, kind, open: false }),
          openChild: (id) => {
            setUi({ focusTitle: id });
            openPage(id);
          },
          openDate: (date) => openToday(date),
          dateMenu: (date, anchor, time) => setDateMenu({ date, anchor, time }),
          onBlockMenu: setBlockMenu,
          resolvePage: (title) => pageIdByTitle(getState(), title),
        }),
        shortcuts,
        leaving,
        OwnKeys,
      ],
      // the editor starts empty and gets the page once it is in the window, see below
      editable,
      editorProps: {
        attributes: { class: 'prose', 'aria-label': 'Page content' },
        clipboardTextSerializer: (slice) => plainTextOf(slice),
        handleDOMEvents: {
          mousedown: (_view, event) => {
            noteMouseButton(instance, event);
            return keepsPicked(instance, event);
          },
          keydown: (_view, event) => {
            noteMouseButton(instance, event);
            return false;
          },
          contextmenu: (_view, event) => {
            // a date has one menu, whichever button opens it
            const date =
              event.target instanceof Element && event.target.closest<HTMLElement>('.date-mention');
            if (date) {
              event.preventDefault();
              date.click();
              return true;
            }
            const click = rightClickOn(instance, event);
            if (!click) return false;
            event.preventDefault();
            if ('block' in click) setBlockMenu(click.block);
            else setTextMenu(click.text);
            return true;
          },
          paste: (view, event) => pastesWordsOnly(view, event),
        },
        handleClickOn: (_view, _pos, node, _nodePos, event) => {
          // ctrl or cmd click follows links like a browser would, a page opening in a tab behind this one
          const href = node.marks?.find((mark) => mark.type.name === 'link')?.attrs.href;
          if (href && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            const page = pageIdFromHref(String(href));
            if (page) openTab(`#/page/${encodeURIComponent(page)}`, { background: !event.shiftKey });
            else openHref(String(href));
            return true;
          }
          return false;
        },
      },
      // only real edits count, tiptap also reports an update when nothing in the page changed
      onUpdate: ({ transaction, appendedTransactions }) => {
        if (!transaction.docChanged && !appendedTransactions.some((tr) => tr.docChanged)) return;
        if (!dirty) callbacks.current.onDirty(true);
        dirty = true;
        if (timer) clearTimeout(timer);
        timer = setTimeout(commit, COMMIT_DELAY_MS);
      },
    });

    setHostPage(instance, pageId);
    instance.on('focus', () => setFocusedEditor(instance));
    const unregister = registerCommit(commit);
    setEditor(instance);
    callbacks.current.onReady?.(instance);

    return () => {
      commit();
      unregister();
      setFocusedEditor(null);
      clearHostPage(instance);
      setEditor(null);
      setBlockMenu(null);
      setTextMenu(null);
      // menus unregister their plugins during the same unmount, destroy once they are done
      setTimeout(() => instance.destroy(), 0);
    };
    // the editor is rebuilt only when the page changes, later doc updates are synced below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId]);

  // the page is put into the editor only after tiptap has attached its block views. tiptap draws whatever the
  // editor holds once before that and again after, and a long page drawn and laid out twice took a phone a
  // second longer to open. this runs before the browser paints, so the empty editor is never seen
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed || filled.current === editor) return;
    filled.current = editor;
    const content = committed.current;
    try {
      editor.view.updateState(
        EditorState.create({ doc: editor.schema.nodeFromJSON(content), plugins: editor.state.plugins }),
      );
    } catch {
      // content the schema does not take as it is goes through tiptap, which mends what it can
      editor.commands.setContent(content as JSONContent, { emitUpdate: false });
    }
  }, [editor]);

  // content changed outside this editor, for example a task ticked in the tasks view
  useEffect(() => {
    if (!editor || editor.isDestroyed || doc === committed.current) return;
    committed.current = doc;
    editor.commands.setContent(doc as JSONContent, { emitUpdate: false });
  }, [doc, editor]);

  useEffect(() => {
    if (editor && !editor.isDestroyed) setEditable(editor, editable);
  }, [editor, editable]);

  // opens with the search match selected and in view
  useEffect(() => {
    if (!editor || !find) return;
    openedAtPlace.add(editor);
    const term = find.toLowerCase();
    let found: { from: number; to: number } | null = null;
    editor.state.doc.descendants((node, pos) => {
      if (found) return false;
      if (!node.isTextblock) return true;
      const text = node.textBetween(0, node.content.size, undefined, '￼').toLowerCase();
      const index = text.indexOf(term);
      if (index !== -1) found = { from: pos + 1 + index, to: pos + 1 + index + term.length };
      return false;
    });
    const match = found as { from: number; to: number } | null;
    if (match) {
      // a match inside a folded toggle opens the toggle, so it can be seen
      editor.view.dispatch(revealAt(editor.state.tr, match.from));
      editor.chain().focus().setTextSelection(match).scrollIntoView().run();
    }
    navigate({ name: 'page', id: pageId, find: null }, { replace: true, pane });
  }, [editor, find, pageId, pane]);

  // opens at the heading or block a link pointed at, briefly lit so the eye finds it. file:id opens at the
  // picture or file it names, from the pages listed under a file in Files
  useEffect(() => {
    if (!editor || !anchor) return;
    // the page is not put back where it was last left, which would scroll away from the block
    openedAtPlace.add(editor);
    let target: number | null = null;
    const fileId = anchor.startsWith('file:') ? anchor.slice(5) : null;
    // task:n opens at the page's nth checklist item, from Tasks and the tasks calendar
    const taskIndex = /^task:(\d+)$/.exec(anchor)?.[1];
    // date:yyyy-mm-dd opens at the line with that date, from a reminder set on it
    const dateAt = /^date:(\d{4}-\d{2}-\d{2})$/.exec(anchor)?.[1];
    const hasDate = (node: ProseNode): boolean => {
      let found = false;
      node.descendants((child) => {
        if (child.type.name === 'dateMention' && child.attrs.date === dateAt) found = true;
        return !found;
      });
      return found;
    };
    let tasksSeen = 0;
    const usesFile = (node: ProseNode): boolean =>
      ['image', 'fileAttachment'].includes(node.type.name) && node.attrs.fileId === fileId;
    editor.state.doc.descendants((node, pos) => {
      if (target !== null) return false;
      const hit = taskIndex
        ? node.type.name === 'taskItem' && tasksSeen++ === Number(taskIndex)
        : dateAt
          ? node.isTextblock && hasDate(node)
          : fileId
            ? usesFile(node)
            : isBlockAnchor(anchor)
              ? node.attrs.blockId === anchor.slice(1)
              : node.type.name === 'heading' && foldText(node.textContent.trim()) === foldText(anchor.trim());
      if (hit) target = pos;
      return !hit;
    });
    const at = target as number | null;
    if (at !== null)
      holdInView(
        () => {
          if (editor.isDestroyed) return null;
          const dom = editor.view.nodeDOM(at);
          return dom instanceof HTMLElement ? dom : null;
        },
        (dom) => {
          // an animation, not a class, so the editor never sees its own content change
          const colours = getComputedStyle(document.documentElement);
          const glow = colours.getPropertyValue('--accent-soft').trim();
          const accent = colours.getPropertyValue('--accent').trim();
          // a picture covers what is behind it, so the glow goes around it
          const picture = dom.querySelector('.image-frame');
          (picture ?? dom).animate(
            picture
              ? [{ outline: `4px solid ${accent}` }, { outline: '4px solid transparent' }]
              : [{ backgroundColor: glow }, { backgroundColor: 'transparent' }],
            { duration: 1800, easing: 'ease-out' },
          );
        },
      );
    navigate({ name: 'page', id: pageId, find: null }, { replace: true, pane });
  }, [editor, anchor, pageId, pane]);

  useEffect(() => {
    if (!editor || !countsSelection) return;
    let frame = 0;
    const count = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (editor.isDestroyed) return;
        const { doc, selection } = editor.state;
        // picked blocks and cells can be in several places
        const text = selection.empty
          ? ''
          : selection.ranges.map(({ $from, $to }) => doc.textBetween($from.pos, $to.pos, ' ', ' ')).join(' ');
        const words = text.split(/\s+/).filter(Boolean).length;
        setSelected(
          words > 0 && editor.isFocused ? { words, characters: text.replace(/\s/g, '').length } : null,
        );
      });
    };
    editor.on('selectionUpdate', count);
    editor.on('blur', count);
    return () => {
      cancelAnimationFrame(frame);
      editor.off('selectionUpdate', count);
      editor.off('blur', count);
    };
  }, [editor, countsSelection]);

  // a picture's menu asks for it to be cropped
  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom;
    const crop = (event: Event) => setCropping((event as CustomEvent<number>).detail);
    dom.addEventListener('morrow:crop', crop);
    // a picture double clicked opens over the window, with the page's other pictures to go through
    const view = (event: Event) => {
      const { pictures, elements } = picturesIn(dom);
      const start = elements.indexOf((event as CustomEvent<HTMLElement>).detail);
      if (start >= 0) setViewing({ pictures, start });
    };
    dom.addEventListener('morrow:lightbox', view);
    // a code block's language button opens the list of languages
    const language = (event: Event) =>
      setLanguagePicker(
        (event as CustomEvent<{ pos: number; anchor: HTMLElement; language: string }>).detail,
      );
    dom.addEventListener('morrow:code-language', language);
    const linked = (event: Event) =>
      setDatabasePicker((event as CustomEvent<{ pos: number; rect: DOMRect }>).detail);
    dom.addEventListener('morrow:linked-view', linked);
    // a picture's menu asks for what it links to, and a click on a linked one opens it
    const pictureLink = (event: Event) =>
      setPictureLink((event as CustomEvent<{ pos: number; rect: DOMRect }>).detail);
    dom.addEventListener('morrow:picture-link', pictureLink);
    const openPicture = (event: Event) => {
      const { link, event: click } = (event as CustomEvent<{ link: string; event: MouseEvent }>).detail;
      const page = pageIdFromHref(link);
      if (page && (click.ctrlKey || click.metaKey))
        openTab(`#/page/${encodeURIComponent(page)}`, { background: !click.shiftKey });
      else openHref(link);
    };
    dom.addEventListener('morrow:picture-open', openPicture);
    // a button block is run, or its steps opened, by the page it is on
    const runButton = (event: Event) =>
      runButtonBlock(editor, pageId, (event as CustomEvent<{ pos: number }>).detail.pos);
    dom.addEventListener('morrow:button-run', runButton);
    const editButton = (event: Event) =>
      setButtonSettings((event as CustomEvent<{ pos: number; anchor: HTMLElement }>).detail);
    dom.addEventListener('morrow:button-edit', editButton);
    return () => {
      dom.removeEventListener('morrow:button-run', runButton);
      dom.removeEventListener('morrow:button-edit', editButton);
      dom.removeEventListener('morrow:linked-view', linked);
      dom.removeEventListener('morrow:picture-link', pictureLink);
      dom.removeEventListener('morrow:picture-open', openPicture);
      dom.removeEventListener('morrow:crop', crop);
      dom.removeEventListener('morrow:lightbox', view);
      dom.removeEventListener('morrow:code-language', language);
    };
  }, [editor, pageId]);

  // ctrl or cmd f from anywhere on the page opens the find bar, in the side of a split being used
  useEffect(() => {
    const open = () => {
      if (pane !== targetPane() || !editor || editor.isDestroyed || (embedded && !editor.isFocused)) return;
      const { from, to, empty } = editor.state.selection;
      const picked = empty ? '' : editor.state.doc.textBetween(from, to, '\n');
      // a picked word or line, never a run of blocks
      const text = picked.includes('\n') ? '' : picked.slice(0, 200);
      setFinding((last) => ({ text, n: (last?.n ?? 0) + 1 }));
    };
    window.addEventListener('morrow:find', open);
    return () => window.removeEventListener('morrow:find', open);
  }, [pane, editor, embedded]);

  if (!editor) return <div className="editor-loading" aria-hidden="true" />;

  // the find bar sits in the view's top corner, under the top bar and clear of the page's text, and the count of
  // picked words in the corner of the window. inside a page on a canvas they would move with that
  const view = finding || selected ? editor.view.dom.closest<HTMLElement>('.view') : null;
  return (
    <div className="editor-host">
      {finding &&
        view &&
        createPortal(<FindBar editor={editor} seed={finding} onClose={() => setFinding(null)} />, view)}
      <EditorContent editor={editor} className="editor-surface" />
      {editable && (
        <>
          {hasWritingBar ? (
            <WritingBar editor={editor} pageId={pageId} onBlockMenu={setBlockMenu} />
          ) : (
            <FormattingMenu editor={editor} pageId={pageId} onBlockMenu={setBlockMenu} />
          )}
          <LinkMenu editor={editor} />
          <TableMenu editor={editor} />
        </>
      )}
      <CommentLayer editor={editor} pageId={pageId} editable={editable} />
      {dateMenu && (
        <Menu
          anchor={dateMenu.anchor}
          label={t('reminders.dateMenu')}
          onClose={() => setDateMenu(null)}
          entries={dateMenuEntries(
            pageId,
            dateMenu.date,
            dateMenu.time,
            () => setTimePicker(dateMenu),
            editable ? () => setDatePicker(dateMenu) : null,
            repeatOfMention(editor, dateMenu.anchor),
            editable
              ? {
                  key: endOfMention(editor, dateMenu.anchor),
                  pick: () => setEndPicker(dateMenu),
                  remove: () => setMentionEnd(editor, dateMenu.anchor, null),
                }
              : null,
          )}
        />
      )}
      {cropping !== null && <CropDialog editor={editor} pos={cropping} onClose={() => setCropping(null)} />}
      {selected &&
        countsSelection &&
        view &&
        createPortal(
          <div className="selection-count" role="status">
            {tp('editor.selectedWords', selected.words, {
              count: selected.words.toLocaleString(getLocale()),
            })}
            {' · '}
            {tp('editor.selectedCharacters', selected.characters, {
              count: selected.characters.toLocaleString(getLocale()),
            })}
          </div>,
          view,
        )}
      {buttonSettings && editable && (
        <ButtonBlockSettings
          editor={editor}
          pageId={pageId}
          pos={buttonSettings.pos}
          anchor={buttonSettings.anchor}
          onClose={() => setButtonSettings(null)}
        />
      )}
      {languagePicker && (
        <SearchPicker
          anchor={languagePicker.anchor}
          label={t('editor.codeLanguage')}
          placeholder={t('editor.findLanguage')}
          value={languagePicker.language}
          options={[
            { value: '', label: t('editor.plainText') },
            ...CODE_LANGUAGES.map((language) => ({
              value: language,
              label: codeLanguageName(language),
            })).sort((a, b) => a.label.localeCompare(b.label)),
          ]}
          onPick={(language) => setCodeLanguage(editor.view, languagePicker.pos, language)}
          onClose={() => setLanguagePicker(null)}
        />
      )}
      {databasePicker && editor && (
        <SearchPicker
          anchor={databasePicker.rect}
          label={t('editor.linkedViewOf')}
          placeholder={t('editor.findDatabase')}
          value=""
          options={Object.values(getState().pages)
            .filter(
              (page) =>
                page.database &&
                !page.encrypted &&
                page.id !== pageId &&
                !isEffectivelyTrashed(getState().pages, page.id),
            )
            .map((page) => ({ value: page.id, label: displayTitle(page) }))
            .sort((a, b) => a.label.localeCompare(b.label))}
          onPick={(id) => {
            const target = getState().pages[id];
            const host = getState().pages[pageId];
            if (!target?.database) return;
            const view = linkedView(target.database, host ? displayTitle(host) : '', newId);
            if (!updateDatabase(id, (current) => ({ ...current, views: [...current.views, view] }))) return;
            editor
              .chain()
              .focus()
              .insertContentAt(databasePicker.pos, [
                {
                  type: 'pageLink',
                  attrs: { id, label: displayTitle(target), embed: true, anchor: view.name },
                },
                { type: 'text', text: ' ' },
              ])
              .run();
          }}
          onClose={() => setDatabasePicker(null)}
        />
      )}
      {pictureLink && (
        <SearchPicker
          anchor={pictureLink.rect}
          label={t('editor.addLink')}
          placeholder={t('editor.pictureLinkHint')}
          value={String(editor.state.doc.nodeAt(pictureLink.pos)?.attrs.link ?? '')}
          options={linkablePages}
          typed={typedLink}
          onPick={(link) => {
            const node = editor.state.doc.nodeAt(pictureLink.pos);
            if (node?.type.name === 'image')
              editor.view.dispatch(
                editor.state.tr.setNodeMarkup(pictureLink.pos, undefined, { ...node.attrs, link }),
              );
          }}
          onClose={() => setPictureLink(null)}
        />
      )}
      {viewing && (
        <Lightbox pictures={viewing.pictures} start={viewing.start} onClose={() => setViewing(null)} />
      )}
      {textMenu && (
        <TextMenu
          editor={editor}
          pageId={pageId}
          pageTitle={displayTitle(getState().pages[pageId])}
          request={textMenu}
          onClose={() => setTextMenu(null)}
        />
      )}
      {datePicker && (
        <MonthPickerPopover
          anchor={datePicker.anchor}
          selected={dateKey(datePicker.date)}
          label={t('reminders.changeDate')}
          onPick={(key) => moveDateMention(editor, datePicker.anchor, key)}
          onClose={() => setDatePicker(null)}
        />
      )}
      {endPicker && (
        <MonthPickerPopover
          anchor={endPicker.anchor}
          selected={endOfMention(editor, endPicker.anchor) ?? dateKey(endPicker.date)}
          label={t('reminders.endDate')}
          onPick={(key) => setMentionEnd(editor, endPicker.anchor, key)}
          onClose={() => setEndPicker(null)}
        />
      )}
      {timePicker && (
        <ReminderTime
          pageId={pageId}
          date={timePicker.date}
          anchor={timePicker.anchor}
          onClose={() => setTimePicker(null)}
        />
      )}
      {blockMenu && (
        <BlockMenu
          editor={editor}
          request={blockMenu}
          pageTitle={displayTitle(getState().pages[pageId])}
          onClose={() => setBlockMenu(null)}
        />
      )}
    </div>
  );
}
