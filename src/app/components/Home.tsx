import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  Check,
  ChevronDown,
  CircleCheckBig,
  EyeOff,
  FileText,
  FileUp,
  Flame,
  GripVertical,
  Hand,
  Hash,
  History,
  LayoutGrid,
  MoveHorizontal,
  PenLine,
  Plus,
  RotateCcw,
  Shuffle,
  Star,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { collectTasks } from '../../core/tasks';
import { activityWeeks, dayLabel, onThisDay, rediscover, streak, totalWords } from '../../core/insights';
import { docToPlainText } from '../../core/doc';
import { COVER_GRADIENTS, displayTitle } from '../../core/model';
import type { PageMeta, WorkspaceState } from '../../core/model';
import { ancestorsOf, isEffectivelyTrashed, livePages } from '../../core/tree';
import { showContextMenu } from '../contextMenu';
import { sortFavorites, useFavoriteOrder } from '../favoriteOrder';
import {
  addHomeBlock,
  blocksFillingIn,
  HOME_PARTS,
  HOME_WIDTHS,
  moveHomeBlock,
  pageBlockId,
  pageOfBlock,
  partOfBlock,
  readHome,
  removeHomeBlock,
  resizeHomeBlock,
} from '../homeLayout';
import type { HomeBlock, HomePart, HomeWidth } from '../homeLayout';
import { importMarkdown } from '../importFiles';
import { createPage, openToday } from '../operations';
import { getPreferences, setPreferences, usePreferences } from '../platform/preferences';
import { navigate, openPage } from '../router';
import { getUi, setUi, toast, useUi } from '../ui';
import { getSession, getState, useWorkspace } from '../workspace';
import { useCover } from './Cover';
import { EmbeddedPage } from './EmbeddedPage';
import { dateLocale, t, tp, useTranslation } from '../i18n';
import type { TranslationKey } from '../i18n';
import { Menu } from './Menu';
import type { MenuEntry } from './Menu';
import { relativeTime } from './primitives';
import { SearchPicker } from './SearchPicker';
import { pageIcon, PageIcon } from './Sidebar';
import { TopBar } from './TopBar';
import { TaskList } from './Views';

// figures for the home page, worked out once for each version of the workspace
const factsCache = new WeakMap<WorkspaceState, ReturnType<typeof computeFacts>>();
function computeFacts(state: WorkspaceState) {
  const today = new Date();
  return {
    openTasks: collectTasks(state).filter((task) => !task.checked),
    words: totalWords(state),
    memories: onThisDay(state, today),
    again: rediscover(state, today),
  };
}
function factsOf(state: WorkspaceState) {
  let facts = factsCache.get(state);
  if (!facts) {
    facts = computeFacts(state);
    factsCache.set(state, facts);
  }
  return facts;
}

function greeting(date: Date, t: (key: TranslationKey) => string): string {
  const hour = date.getHours();
  if (hour < 5) return t('home.greetings.night');
  if (hour < 12) return t('home.greetings.morning');
  if (hour < 18) return t('home.greetings.afternoon');
  return t('home.greetings.evening');
}

// pages without a cover still get one of the gradients, the same one every time
function cardGradient(page: PageMeta): string {
  let hash = 0;
  for (const char of page.id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `cover-gradient-${(hash % COVER_GRADIENTS) + 1}`;
}

function PageCard({ page }: { page: PageMeta }) {
  const state = useWorkspace();
  const { className, image } = useCover(page.cover);
  const path = ancestorsOf(state.pages, page.id).reverse().map(displayTitle).join(' / ');
  return (
    <button type="button" className="home-card" data-page-id={page.id} onClick={() => openPage(page.id)}>
      <span
        className={`home-card-cover ${page.cover ? className : cardGradient(page)}`}
        style={image ? { backgroundImage: `url("${image}")` } : undefined}
      >
        <span className="home-card-icon">
          <PageIcon page={page} />
        </span>
      </span>
      <span className="home-card-body">
        <span className="home-card-title">{displayTitle(page)}</span>
        <span className="home-card-meta">
          {path ? `${path} · ` : ''}
          {relativeTime(Math.max(page.updatedAt, page.lastOpenedAt ?? 0))}
        </span>
      </span>
    </button>
  );
}

const WEEKS = 53;
// how much of the year there is room for beside something else
const SHOWN_WEEKS: Record<HomeWidth, number> = { full: WEEKS, wide: 40, half: 28, narrow: 18 };

// a year of writing, one square a day, filling the width like github's chart. a narrow one shows its last months
function Heatmap({
  activity,
  locale,
  width,
}: {
  activity: Record<string, number>;
  locale: string;
  width: HomeWidth;
}) {
  const { t } = useTranslation();
  const year = activityWeeks(activity, new Date(), WEEKS, getPreferences().weekStart);
  const weeks = year.slice(-SHOWN_WEEKS[width]);
  const days = year.flat().filter((day) => !day.future);
  const max = Math.max(1, ...days.map((day) => day.count));
  const level = (count: number) => (count === 0 ? 0 : Math.min(4, Math.ceil((count / max) * 4)));
  const active = days.filter((day) => day.count > 0).length;
  // a month name over the first week that starts in that month
  const months = weeks.map((week, index) => {
    const first = week[0]!.key;
    const previous = index > 0 ? weeks[index - 1]![0]!.key : null;
    return !previous || previous.slice(5, 7) !== first.slice(5, 7)
      ? new Date(`${first}T00:00`).toLocaleDateString(dateLocale(), { month: 'short' })
      : '';
  });
  return (
    <div className="heatmap-card" style={{ '--weeks': weeks.length } as React.CSSProperties}>
      <div className="heatmap-months" aria-hidden="true">
        {months.map((month, index) => (
          <span key={index}>{index > 0 && index < weeks.length - 2 ? month : ''}</span>
        ))}
      </div>
      <div className="heatmap" role="img" aria-label={t('home.writingAria', { active })}>
        {weeks.map((week, index) => (
          <div key={index} className="heatmap-week">
            {week.map((day) => (
              <span
                key={day.key}
                className={`heatmap-day level-${day.future ? 'future' : level(day.count)}`}
                title={day.future ? '' : `${dayLabel(day.key)}: ${tp('home.saveCount', day.count)}`}
              />
            ))}
          </div>
        ))}
      </div>
      <div className="heatmap-foot">
        <span>
          {t('home.wroteOnDays', {
            count: active.toLocaleString(locale),
            days: active === 1 ? t('home.wroteDaySingle') : t('home.wroteDayPlural'),
          })}
        </span>
        <span className="heatmap-legend" aria-hidden="true">
          {t('home.heatmapLess')}
          {[0, 1, 2, 3, 4].map((value) => (
            <span key={value} className={`heatmap-day level-${value}`} />
          ))}
          {t('home.heatmapMore')}
        </span>
      </div>
    </div>
  );
}

function Stats({ state }: { state: WorkspaceState }) {
  const { t } = useTranslation();
  const { openTasks, words } = factsOf(state);
  const live = livePages(state.pages).length;
  // read on every render, the workspace changing rerenders this view so it follows writing as it happens
  const days = streak(getSession().activity(), new Date());
  return (
    <div className="home-stats">
      <div className="home-stat tint-orange">
        <Flame size={18} />
        <strong>{days}</strong>
        <span>{t('home.writingStreak')}</span>
      </div>
      <div className="home-stat tint-blue">
        <FileText size={18} />
        <strong>{live.toLocaleString()}</strong>
        <span>{live === 1 ? t('home.pageSingle') : t('home.pagePlural')}</span>
      </div>
      <div className="home-stat tint-green">
        <PenLine size={18} />
        <strong>{words.toLocaleString()}</strong>
        <span>{words === 1 ? t('home.wordSingle') : t('home.wordPlural')}</span>
      </div>
      <button type="button" className="home-stat tint-purple" onClick={() => navigate({ name: 'tasks' })}>
        <CircleCheckBig size={18} />
        <strong>{openTasks.length}</strong>
        <span>{openTasks.length === 1 ? t('home.openTaskSingle') : t('home.openTaskPlural')}</span>
      </button>
    </div>
  );
}

function Greeting() {
  const { t } = useTranslation();
  const prefs = usePreferences();
  const now = new Date();
  return (
    <header className="home-header">
      <div className="home-hello">
        <p className="home-date">
          {now.toLocaleDateString(dateLocale(), {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          })}
        </p>
        <h1 className="home-greeting">
          {greeting(now, t)}
          {prefs.name ? `, ${prefs.name}` : ''}.
        </h1>
      </div>
      {!prefs.hiddenModules.includes('daily') && (
        <button type="button" className="button primary home-today" onClick={() => openToday()}>
          <CalendarDays size={15} /> {t('home.todayNote')}
        </button>
      )}
    </header>
  );
}

function PageLinks({ pages, icons }: { pages: PageMeta[]; icons?: boolean }) {
  return (
    <ul className="link-list">
      {pages.map((page) => (
        <li key={page.id}>
          <button type="button" className="link-row" data-page-id={page.id} onClick={() => openPage(page.id)}>
            {icons && <PageIcon page={page} />}
            <span className="link-row-title">{displayTitle(page)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

// a page put on home, with what is on it under its name
function PinnedPage({ page }: { page: PageMeta }) {
  // these two show their own name with a way to open them
  if (page.kind === 'canvas' || page.database) return <EmbeddedPage pageId={page.id} />;
  return (
    <div className="home-page">
      <button
        type="button"
        className="home-page-title"
        data-page-id={page.id}
        onClick={() => openPage(page.id)}
      >
        <PageIcon page={page} />
        <span>{displayTitle(page)}</span>
      </button>
      <div className="home-page-body">
        <EmbeddedPage pageId={page.id} />
      </div>
    </div>
  );
}

interface Shown {
  name: string;
  // a heading over it, for the parts that need one to say what they are
  heading?: React.ReactNode;
  // nothing when there is nothing to show, such as a day without memories
  body: React.ReactNode;
}

function useShown(): (block: HomeBlock) => Shown | null {
  const { t, locale } = useTranslation();
  const state = useWorkspace();
  const live = useMemo(() => livePages(state.pages), [state.pages]);
  const recent = useMemo(
    () =>
      live
        .filter((page) => page.kind !== 'journal' && page.kind !== 'templates')
        .sort(
          (a, b) => Math.max(b.lastOpenedAt ?? 0, b.updatedAt) - Math.max(a.lastOpenedAt ?? 0, a.updatedAt),
        )
        .slice(0, 6),
    [live],
  );
  const order = useFavoriteOrder();
  const favorites = useMemo(
    () =>
      sortFavorites(
        live.filter((page) => page.favorite),
        order,
        (a, b) => displayTitle(a).localeCompare(displayTitle(b)),
      ),
    [live, order],
  );
  const { openTasks, memories, again } = factsOf(state);

  return (block) => {
    const pageId = pageOfBlock(block.id);
    if (pageId) {
      const page = state.pages[pageId];
      const there = page && !isEffectivelyTrashed(state.pages, pageId);
      return {
        name: there ? displayTitle(page) : t('canvas.pageMissing'),
        body: there ? <PinnedPage page={page} /> : null,
      };
    }
    switch (partOfBlock(block.id)) {
      case 'greeting':
        return { name: t('home.parts.greeting'), body: <Greeting /> };
      case 'stats':
        return { name: t('home.parts.stats'), body: <Stats state={state} /> };
      case 'recent':
        return {
          name: t('home.jumpBackIn'),
          heading: t('home.jumpBackIn'),
          body: recent.length > 0 && (
            <div className="home-cards">
              {recent.map((page) => (
                <PageCard key={page.id} page={page} />
              ))}
            </div>
          ),
        };
      case 'favorites':
        return {
          name: t('sidebar.favorites'),
          heading: t('sidebar.favorites'),
          body:
            favorites.length > 0 ? (
              <PageLinks pages={favorites} icons />
            ) : (
              <p className="muted small">{t('home.favoritesHint')}</p>
            ),
        };
      case 'tasks':
        return {
          name: t('home.openTasks'),
          heading: (
            <>
              {t('home.openTasks')} <span className="section-count">{openTasks.length}</span>
            </>
          ),
          body: openTasks.length > 0 && <TaskList tasks={openTasks.slice(0, 6)} state={state} />,
        };
      case 'writing':
        return {
          name: t('home.yourWriting'),
          heading: t('home.yourWriting'),
          body: <Heatmap activity={getSession().activity()} locale={locale} width={block.width} />,
        };
      case 'memories':
        return {
          name: t('home.onThisDay'),
          heading: t('home.onThisDay'),
          body: memories.length > 0 && <PageLinks pages={memories} />,
        };
      case 'rediscover':
        return {
          name: t('home.rediscover'),
          heading: (
            <>
              <Shuffle size={12} /> {t('home.rediscover')}
            </>
          ),
          body: again && (
            <button
              type="button"
              className="rediscover"
              data-page-id={again.id}
              onClick={() => openPage(again.id)}
            >
              <strong>{displayTitle(again)}</strong>
              <span>{docToPlainText(state.docs[again.id] ?? { type: 'doc' }).slice(0, 180)}…</span>
            </button>
          ),
        };
      default:
        return null;
    }
  };
}

const setHome = (home: HomeBlock[]) => setPreferences({ home });

function takeOff(id: string, name: string): void {
  const before = getPreferences().home;
  setHome(removeHomeBlock(before, id));
  toast(t('home.hidden', { name }), {
    action: { label: t('toasts.undo'), run: () => setHome(before) },
  });
}

const widthEntries = (block: HomeBlock): MenuEntry[] =>
  HOME_WIDTHS.map((width) => ({
    label: t(`home.widths.${width}`),
    checked: block.width === width,
    onSelect: () => setHome(resizeHomeBlock(getPreferences().home, block.id, width)),
  }));

// what a right click on a part of home offers, a page or a task shown in it has a menu of its own
function blockEntries(block: HomeBlock, name: string): MenuEntry[] {
  const { home } = getPreferences();
  const index = home.findIndex((item) => item.id === block.id);
  return [
    { label: t('home.width'), icon: MoveHorizontal, submenu: widthEntries(block) },
    {
      label: t('editor.moveUp'),
      icon: ArrowUp,
      disabled: index <= 0,
      onSelect: () => setHome(moveHomeBlock(getPreferences().home, block.id, -1)),
    },
    {
      label: t('editor.moveDown'),
      icon: ArrowDown,
      disabled: index === home.length - 1,
      onSelect: () => setHome(moveHomeBlock(getPreferences().home, block.id, 1)),
    },
    { label: t('home.hide'), icon: EyeOff, onSelect: () => takeOff(block.id, name) },
    ...(getUi().homeEditing
      ? []
      : [
          { separator: true as const },
          { label: t('home.customise'), icon: LayoutGrid, onSelect: () => setUi({ homeEditing: true }) },
        ]),
  ];
}

// over a block while home is laid out: a grip to drag it by, how wide it is and a way to take it off
function BlockBar({
  block,
  name,
  onDragStart,
  onDragEnd,
}: {
  block: HomeBlock;
  name: string;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <div className="home-block-bar">
      <button
        type="button"
        className="icon-button small drag-grip"
        draggable
        aria-label={t('home.move', { name })}
        title={t('settings.sidebar.moveHint')}
        // a finger can not drag it, so a tap says where it can go
        onClick={(event) => showContextMenu(event, name, blockEntries(block, name))}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', name);
          const frame = event.currentTarget.closest('.home-block');
          if (frame) event.dataTransfer.setDragImage(frame, 16, 16);
          onDragStart();
        }}
        onDragEnd={onDragEnd}
        onKeyDown={(event) => {
          const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
          if (!step) return;
          event.preventDefault();
          setHome(moveHomeBlock(getPreferences().home, block.id, step as -1 | 1));
        }}
      >
        <GripVertical size={14} />
      </button>
      <span className="home-block-name">{name}</span>
      <button
        type="button"
        className="button small quiet"
        aria-haspopup="menu"
        aria-label={t('home.widthOf', { name })}
        title={t('home.width')}
        onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}
      >
        {t(`home.widths.${block.width}`)} <ChevronDown size={12} />
      </button>
      <button
        type="button"
        className="icon-button small"
        aria-label={`${t('home.hide')}: ${name}`}
        title={t('home.hide')}
        onClick={() => takeOff(block.id, name)}
      >
        <X size={14} />
      </button>
      {anchor && (
        <Menu
          anchor={anchor}
          label={t('home.widthOf', { name })}
          entries={widthEntries(block)}
          onClose={() => setAnchor(null)}
        />
      )}
    </div>
  );
}

// adding a part that is not on home, or any page, and going back to how home started
function EditBar({ shown }: { shown: (block: HomeBlock) => Shown | null }) {
  const { t } = useTranslation();
  const { home } = usePreferences();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [picker, setPicker] = useState<HTMLElement | null>(null);
  const add = (id: string) => setHome(addHomeBlock(getPreferences().home, id));
  const missing = HOME_PARTS.filter((part) => !home.some((block) => block.id === part));
  const { pages } = getState();
  return (
    <div className="home-edit-bar" role="toolbar" aria-label={t('home.customise')}>
      <p>{t('home.editHint')}</p>
      <button
        type="button"
        className="button small"
        aria-haspopup="menu"
        onClick={(event) => setMenu(menu ? null : event.currentTarget)}
      >
        <Plus size={14} /> {t('home.add')}
      </button>
      <button
        type="button"
        className="button small"
        onClick={() => {
          const before = getPreferences().home;
          setHome(readHome(undefined));
          toast(t('home.resetDone'), {
            action: { label: t('toasts.undo'), run: () => setHome(before) },
          });
        }}
      >
        <RotateCcw size={14} /> {t('home.reset')}
      </button>
      <button type="button" className="button small primary" onClick={() => setUi({ homeEditing: false })}>
        <Check size={14} /> {t('home.done')}
      </button>
      {menu && (
        <Menu
          anchor={menu}
          label={t('home.add')}
          onClose={() => setMenu(null)}
          entries={[
            ...missing.map((part) => ({
              label: shown({ id: part, width: 'full' })?.name ?? part,
              icon: PART_ICONS[part],
              onSelect: () => add(part),
            })),
            ...(missing.length > 0 ? [{ separator: true as const }] : []),
            { label: t('home.addPage'), icon: FileText, onSelect: () => setPicker(menu) },
          ]}
        />
      )}
      {picker && (
        <SearchPicker
          anchor={picker}
          label={t('home.addPage')}
          placeholder={t('dialogs.move.placeholder')}
          value=""
          options={livePages(pages)
            .filter(
              (page) => page.kind !== 'folder' && !home.some((block) => block.id === pageBlockId(page.id)),
            )
            .map((page) => ({
              value: page.id,
              label: displayTitle(page),
              icon: pageIcon(page),
              keywords: ancestorsOf(pages, page.id).map(displayTitle).join(' '),
            }))
            .sort((a, b) => a.label.localeCompare(b.label))}
          onPick={(id) => add(pageBlockId(id))}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}

const PART_ICONS: Record<HomePart, LucideIcon> = {
  greeting: Hand,
  stats: Hash,
  recent: History,
  favorites: Star,
  tasks: CircleCheckBig,
  writing: PenLine,
  memories: CalendarDays,
  rediscover: Shuffle,
};

function EmptyVault() {
  const { t } = useTranslation();
  return (
    <section className="home-empty">
      <h2>{t('home.emptyVaultTitle')}</h2>
      <p>{t('home.emptyVaultBody')}</p>
      <div className="button-row">
        <button type="button" className="button primary" onClick={() => createPage()}>
          <Plus size={15} /> {t('home.createPageButton')}
        </button>
        <button type="button" className="button" onClick={() => void importMarkdown()}>
          <FileUp size={15} /> {t('home.importButton')}
        </button>
      </div>
    </section>
  );
}

export function HomeView() {
  const { t } = useTranslation();
  const state = useWorkspace();
  const { home } = usePreferences();
  const editing = useUi().homeEditing;
  const shown = useShown();
  const [dragging, setDragging] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; zone: 'before' | 'after' } | null>(null);
  const empty = useMemo(() => livePages(state.pages).length === 0, [state.pages]);
  const parts = new Map(home.map((block) => [block.id, shown(block)]));
  const filling = editing ? null : blocksFillingIn(home, (id) => !!parts.get(id)?.body);
  // home left while it was being laid out opens as itself the next time
  useEffect(() => () => setUi({ homeEditing: false }), []);

  return (
    <div className="view">
      <TopBar
        actions={
          <button
            type="button"
            className={`icon-button${editing ? ' is-active' : ''}`}
            aria-label={t('home.customise')}
            aria-pressed={editing}
            title={t('home.customise')}
            onClick={() => setUi({ homeEditing: !editing })}
          >
            <LayoutGrid size={16} strokeWidth={1.75} />
          </button>
        }
      >
        <span className="topbar-title">{t('home.title')}</span>
      </TopBar>
      <div className="page-scroll">
        <div className="home">
          {editing && <EditBar shown={shown} />}
          <div className={`home-blocks${editing ? ' is-editing' : ''}`}>
            {home.map((block) => {
              const part = parts.get(block.id);
              if (!part || (!part.body && !editing)) return null;
              // the bar over it says its name already while home is laid out
              const headed = !!part.heading && !editing;
              return (
                <div
                  key={block.id}
                  className={`home-block width-${block.width}${filling?.has(block.id) ? ' is-filling' : ''}${dragging === block.id ? ' is-dragging' : ''}${drop?.id === block.id ? ` drop-${drop.zone}` : ''}`}
                  onContextMenu={(event) => {
                    const target = event.target as Element;
                    if (event.defaultPrevented || target.closest(OWN_MENU)) return;
                    showContextMenu(event, part.name, blockEntries(block, part.name));
                  }}
                  onDragOver={(event) => {
                    if (!dragging || dragging === block.id) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                    // blocks beside each other are told apart left and right, one with a row to itself up and down
                    const box = event.currentTarget.getBoundingClientRect();
                    const alone = box.width > event.currentTarget.parentElement!.clientWidth * 0.9;
                    const first = alone
                      ? event.clientY < box.top + box.height / 2
                      : event.clientX < box.left + box.width / 2;
                    const zone = first ? 'before' : 'after';
                    if (drop?.id !== block.id || drop.zone !== zone) setDrop({ id: block.id, zone });
                  }}
                  onDrop={(event) => {
                    if (!dragging) return;
                    event.preventDefault();
                    if (drop) setHome(moveHomeBlock(getPreferences().home, dragging, drop));
                    setDragging(null);
                    setDrop(null);
                  }}
                >
                  {editing && (
                    <BlockBar
                      block={block}
                      name={part.name}
                      onDragStart={() => setDragging(block.id)}
                      onDragEnd={() => {
                        setDragging(null);
                        setDrop(null);
                      }}
                    />
                  )}
                  <section
                    className="home-section"
                    aria-label={headed ? undefined : part.name}
                    aria-labelledby={headed ? `home-${block.id}` : undefined}
                  >
                    {headed && (
                      <h2 id={`home-${block.id}`} className="section-label">
                        {part.heading}
                      </h2>
                    )}
                    {part.body || <p className="muted small">{t('home.nothingYet')}</p>}
                  </section>
                </div>
              );
            })}
          </div>
          {empty && <EmptyVault />}
        </div>
      </div>
    </div>
  );
}

// what a right click on home leaves to itself: a page, a row, the words of a page shown there and a field
const OWN_MENU = '[data-page-id], [data-row-id], .ProseMirror, .canvas-view, input, textarea';
