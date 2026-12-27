import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  Check,
  Columns2,
  Loader2,
  Maximize2,
  Menu as MenuIcon,
  MoreHorizontal,
  PanelLeftOpen,
  Pencil,
  Star,
  X,
  Eye,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { displayTitle } from '../../core/model';
import type { PageMeta } from '../../core/model';
import { ancestorsOf } from '../../core/tree';
import { runAction } from '../actions';
import { withKeys } from '../shortcuts';
import { toggleFavorite } from '../operations';
import { usePreferences } from '../platform/preferences';
import { openPage } from '../router';
import {
  canGo,
  closeMain,
  closePeek,
  closeSide,
  goBack,
  goForward,
  swapSides,
  usePane,
  useTabs,
} from '../tabs';
import { setUi } from '../ui';
import { getSession, useSaveStatus, useWorkspace } from '../workspace';
import { Menu } from './Menu';
import { dateLocale, useTranslation } from '../i18n';
import type { MenuEntry } from './Menu';
import { exactTime, relativeTime } from './primitives';

export function SidebarToggle() {
  const { t } = useTranslation();
  const prefs = usePreferences();
  return (
    <>
      <button
        type="button"
        className="icon-button mobile-only"
        aria-label={t('topBar.openSidebar')}
        onClick={() => setUi({ mobileSidebar: true })}
      >
        <MenuIcon size={18} strokeWidth={1.75} />
      </button>
      {!prefs.sidebarOpen && (
        <button
          type="button"
          className="icon-button desktop-only"
          aria-label={t('topBar.showSidebar')}
          title={withKeys(t('topBar.showSidebar'), 'view.sidebar')}
          onClick={() => runAction('view.sidebar')}
        >
          <PanelLeftOpen size={16} strokeWidth={1.75} />
        </button>
      )}
    </>
  );
}

// switches every page between view mode, the eye, and edit mode, the pencil
function ReadingToggle() {
  const { t } = useTranslation();
  const reading = usePreferences().readingMode;
  const label = reading ? t('topBar.editingMode') : t('topBar.readingMode');
  return (
    <button
      type="button"
      className={`icon-button${reading ? ' is-reading' : ''}`}
      aria-label={label}
      title={withKeys(label, 'view.reading')}
      aria-pressed={reading}
      onClick={() => runAction('view.reading')}
    >
      {reading ? <Pencil size={16} strokeWidth={1.75} /> : <Eye size={16} strokeWidth={1.75} />}
    </button>
  );
}

// back and forward for the side of the window this bar belongs to
function HistoryButtons() {
  const { t } = useTranslation();
  const pane = usePane();
  const { tabs, active } = useTabs();
  const tab = tabs.find((item) => item.id === active);
  const back = tab ? canGo(tab, pane, 'back') : false;
  const forward = tab ? canGo(tab, pane, 'forward') : false;
  return (
    <span className="history-buttons">
      <button
        type="button"
        className="icon-button"
        aria-label={t('topBar.goBack')}
        title={withKeys(t('topBar.goBack'), 'go.back')}
        disabled={!back}
        onClick={() => goBack(pane)}
      >
        <ArrowLeft size={16} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        className="icon-button"
        aria-label={t('topBar.goForward')}
        title={withKeys(t('topBar.goForward'), 'go.forward')}
        disabled={!forward}
        onClick={() => goForward(pane)}
      >
        <ArrowRight size={16} strokeWidth={1.75} />
      </button>
    </span>
  );
}

// opening a split, and once there is one, closing either side of it. the second one swaps them too
function SplitButtons() {
  const { t } = useTranslation();
  const pane = usePane();
  const { tabs, active } = useTabs();
  const split = Boolean(tabs.find((item) => item.id === active)?.side);
  if (pane === 'peek')
    return (
      <button
        type="button"
        className="icon-button"
        aria-label={t('common.close')}
        title={t('common.close')}
        onClick={closePeek}
      >
        <X size={16} strokeWidth={1.75} />
      </button>
    );
  if (split)
    return (
      <>
        {pane === 'side' && (
          <button
            type="button"
            className="icon-button desktop-only"
            aria-label={t('topBar.swapSplit')}
            title={t('topBar.swapTheTwoSides')}
            onClick={swapSides}
          >
            <ArrowRightLeft size={15} strokeWidth={1.75} />
          </button>
        )}
        <button
          type="button"
          className="icon-button desktop-only"
          aria-label={t('topBar.closeThisSide')}
          title={t('topBar.closeThisSide')}
          onClick={pane === 'side' ? closeSide : closeMain}
        >
          <X size={16} strokeWidth={1.75} />
        </button>
      </>
    );
  return (
    <button
      type="button"
      className="icon-button desktop-only"
      aria-label={t('topBar.openSplit')}
      title={withKeys(t('topBar.openSplit'), 'view.split')}
      onClick={() => runAction('view.split')}
    >
      <Columns2 size={16} strokeWidth={1.75} />
    </button>
  );
}

export function SaveIndicator({ editing }: { editing: boolean }) {
  const { t } = useTranslation();
  const status = useSaveStatus();
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  if (status.state === 'error') {
    return (
      <button
        type="button"
        className="save-status is-error"
        role="alert"
        title={t('topBar.saveError', { error: status.error ?? t('topBar.unknownError') })}
        onClick={() => void getSession().flush()}
      >
        <AlertTriangle size={14} /> <span className="save-label">{t('topBar.saveFailed')}</span>
      </button>
    );
  }
  // the spinner only shows while the file is being written. between edits it says the page was edited and
  // is saved a moment after the typing stops
  if (status.state === 'saving') {
    return (
      <span className="save-status is-saving">
        <Loader2 size={13} className="spin" /> <span className="save-label">{t('topBar.saving')}</span>
      </span>
    );
  }
  if (editing || status.state === 'pending') {
    return (
      <span className="save-status is-pending" title={t('topBar.unsavedHelp')}>
        <span className="save-dot" aria-hidden="true" />{' '}
        <span className="save-label">{t('topBar.unsaved')}</span>
      </span>
    );
  }
  return (
    <span
      className="save-status"
      title={
        status.lastSavedAt
          ? t('topBar.savedAt', { time: new Date(status.lastSavedAt).toLocaleTimeString(dateLocale()) })
          : t('topBar.allSavedHere')
      }
    >
      <Check size={14} /> <span className="save-label">{t('topBar.saved')}</span>
    </span>
  );
}

export function TopBar({
  page,
  editing,
  menu,
  actions,
  children,
}: {
  page?: PageMeta;
  editing?: boolean;
  menu?: () => MenuEntry[];
  // buttons of a view's own, beside the ones every view has
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const state = useWorkspace();
  const pane = usePane();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const { t } = useTranslation();
  const trail = page ? ancestorsOf(state.pages, page.id).reverse() : [];

  return (
    <header className="topbar">
      <div className="topbar-nav">
        {pane === 'main' && <SidebarToggle />}
        {pane !== 'peek' && <HistoryButtons />}
        {pane === 'peek' && page && (
          <button
            type="button"
            className="icon-button"
            aria-label={t('database.openAsAFullPage')}
            title={t('database.openAsAFullPage')}
            onClick={() => openPage(page.id)}
          >
            <Maximize2 size={15} strokeWidth={1.75} />
          </button>
        )}
      </div>
      <div className="topbar-center">
        {page ? (
          <nav className="breadcrumbs" aria-label={t('topBar.breadcrumb')}>
            <ol>
              {trail.map((ancestor) => (
                <li key={ancestor.id}>
                  <button
                    type="button"
                    className="crumb"
                    data-page-id={ancestor.id}
                    title={displayTitle(ancestor)}
                    onClick={() => openPage(ancestor.id)}
                  >
                    {displayTitle(ancestor)}
                  </button>
                  <span className="crumb-sep" aria-hidden="true">
                    /
                  </span>
                </li>
              ))}
              <li>
                <span className="crumb is-current" aria-current="page" title={displayTitle(page)}>
                  {displayTitle(page)}
                </span>
              </li>
            </ol>
          </nav>
        ) : (
          children
        )}
      </div>
      <div className="topbar-actions">
        {/* saving is the same for both sides of a split, so it shows once */}
        {pane !== 'side' && <SaveIndicator editing={editing ?? false} />}
        {page && (
          <>
            <span
              className="topbar-meta"
              title={[
                t('topBar.edited', { time: exactTime(page.updatedAt) }),
                t('topBar.created', { time: exactTime(page.createdAt) }),
              ].join('\n')}
            >
              {t('topBar.edited', { time: relativeTime(page.updatedAt) })}
            </span>
            {/* a page's outline opens from here when the page is too narrow to show it beside itself */}
            <span className="topbar-outline-slot" />
            <ReadingToggle />
            <button
              type="button"
              className={`icon-button${page.favorite ? ' is-favorite' : ''}`}
              aria-label={page.favorite ? t('pageMenu.removeFromFavorites') : t('pageMenu.addToFavorites')}
              title={page.favorite ? t('pageMenu.removeFromFavorites') : t('pageMenu.addToFavorites')}
              aria-pressed={page.favorite}
              onClick={() => toggleFavorite(page.id)}
            >
              <Star size={16} strokeWidth={1.75} />
            </button>
          </>
        )}
        {menu && (
          <button
            type="button"
            className="icon-button"
            aria-label={t('pageMenu.pageOptions')}
            title={t('pageMenu.pageOptions')}
            aria-haspopup="menu"
            onClick={(event) => setAnchor(event.currentTarget)}
          >
            <MoreHorizontal size={18} strokeWidth={1.75} />
          </button>
        )}
        {actions}
        <SplitButtons />
      </div>
      {anchor && menu && (
        <Menu
          anchor={anchor}
          entries={menu()}
          onClose={() => setAnchor(null)}
          placement="bottom-end"
          label={t('pageMenu.pageOptions')}
        />
      )}
    </header>
  );
}
