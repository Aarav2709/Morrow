import { useMemo, useState } from 'react';
import { displayTitle } from '../../core/model';
import type { PageId } from '../../core/model';
import { foldText } from '../../core/search';
import { ancestorsOf, childrenOf, flattenTree, isDescendantOf } from '../../core/tree';
import { allActions } from '../actions';
import { formatShortcut } from '../keys';
import { commandName, shortcutOf, WRITING } from '../shortcuts';
import type { Command } from '../shortcuts';
import { expandPage, movePage } from '../operations';
import { isMobile } from '../platform/desktop';
import { usePreferences } from '../platform/preferences';
import { closeConfirm, closeDialog, openDialog, useUi } from '../ui';
import type { Confirm } from '../ui';
import { run, useWorkspace } from '../workspace';
import { CaptureDialog } from './CaptureDialog';
import { CsvDialog } from './database/CsvDialog';
import { EmojiPicker } from './EmojiPicker';
import { EncryptDialog } from './EncryptDialog';
import { FilePicker } from './FilePicker';
import { FileViewer } from './FileViewer';
import { HistoryDialog } from './HistoryDialog';
import { ImportDialog } from './ImportDialog';
import { MathDialog } from './MathDialog';
import { NewVaultDialog } from './NewVaultDialog';
import { Dialog } from './primitives';
import { SettingsDialog } from './Settings';
import { useTranslation } from '../i18n';
import { SourceDialog } from './SourceDialog';
import { PairDialog } from './SyncSettings';
import { TemplateDialog } from './TemplateDialog';
import { WelcomeDialog } from './WelcomeDialog';
import { SessionManagerModal } from '../assistant/SessionManagerModal';

function PageIconPicker({ pageId }: { pageId: PageId }) {
  const { t } = useTranslation();
  const page = useWorkspace().pages[pageId];
  if (!page) return null;
  return (
    <EmojiPicker
      title={t('emoji.title', { title: displayTitle(page) })}
      current={page.icon}
      onPick={(icon) => run({ type: 'page.setIcon', id: pageId, icon, now: Date.now() })}
    />
  );
}

export function Dialogs() {
  const { dialog, confirm, importing } = useUi();
  return (
    <>
      {dialog && <OpenDialog dialog={dialog} />}
      {confirm && <ConfirmDialog confirm={confirm} />}
      {importing && <ImportDialog job={importing} />}
    </>
  );
}

function ConfirmDialog({ confirm }: { confirm: Confirm }) {
  const { t } = useTranslation();
  const cancel = () => {
    closeConfirm();
    confirm.onCancel?.();
  };
  return (
    <Dialog
      title={confirm.title}
      size="small"
      onClose={cancel}
      footer={
        <>
          <button
            type="button"
            className="button"
            onClick={() => {
              if (!confirm.other) return cancel();
              closeConfirm();
              confirm.other.run();
            }}
          >
            {confirm.other?.label ?? t('common.cancel')}
          </button>
          <button
            type="button"
            className={`button ${confirm.danger ? 'danger-solid' : 'primary'}`}
            data-autofocus
            onClick={() => {
              closeConfirm();
              confirm.onConfirm();
            }}
          >
            {confirm.confirmLabel}
          </button>
        </>
      }
    >
      <p>{confirm.body}</p>
    </Dialog>
  );
}

function OpenDialog({ dialog }: { dialog: NonNullable<ReturnType<typeof useUi>['dialog']> }) {
  switch (dialog.kind) {
    case 'settings':
      return <SettingsDialog section={dialog.section} />;
    case 'shortcuts':
      return <ShortcutsDialog />;
    case 'welcome':
      return <WelcomeDialog />;
    case 'newVault':
      return <NewVaultDialog onClose={closeDialog} />;
    case 'move':
      return <MoveDialog pageId={dialog.pageId} />;
    case 'history':
      return <HistoryDialog pageId={dialog.pageId} />;
    case 'icon':
      return <PageIconPicker pageId={dialog.pageId} />;
    case 'emoji':
      return <EmojiPicker title={dialog.title} current={dialog.current} onPick={dialog.onPick} />;
    case 'source':
      return (
        <SourceDialog
          title={dialog.title}
          value={dialog.value}
          language={dialog.language}
          displayMode={dialog.displayMode ?? false}
          onSave={dialog.onSave}
        />
      );
    case 'math':
      return (
        <MathDialog
          value={dialog.value}
          block={dialog.block}
          onSave={dialog.onSave}
          onCancel={dialog.onCancel}
        />
      );
    case 'template':
      return <TemplateDialog parentId={dialog.parentId} />;
    case 'files':
      return <FilePicker {...dialog} onClose={closeDialog} />;
    case 'file':
      return (
        <FileViewer
          path={dialog.path}
          among={dialog.among}
          editable={dialog.editable}
          onClose={closeDialog}
        />
      );
    case 'encrypt':
      return <EncryptDialog pageId={dialog.pageId} />;
    case 'pair':
      return <PairDialog />;
    case 'capture':
      return <CaptureDialog />;
    case 'sessionManager':
      return <SessionManagerModal />;
    case 'csv':
      return (
        <CsvDialog
          fileName={dialog.fileName}
          lines={dialog.lines}
          dropped={dialog.dropped}
          into={dialog.into}
        />
      );
  }
}

function ShortcutsDialog() {
  const { t } = useTranslation();
  const { assistant } = usePreferences();
  // the same ones as in settings, only those that have keys
  const everywhere = allActions().filter((action) => assistant || !/^(?:assistant|acp)\./.test(action.id));
  const rows = (commands: Command[]): Array<[string, string]> =>
    commands.flatMap((command) => {
      const keys = shortcutOf(command.id);
      return keys ? [[commandName(command), keys] as [string, string]] : [];
    });
  const writing: Array<[string, string]> = [
    [t('dialogs.keyInsertBlock'), '/'],
    [t('dialogs.keyLinkPage'), '[['],
    ...rows(WRITING),
    [t('dialogs.keyIndent'), 'Tab  Shift+Tab'],
    [t('dialogs.keyUndo'), `${formatShortcut('Mod+Z')}  ${formatShortcut('Mod+Shift+Z')}`],
    [t('dialogs.keyAddFile'), t('dialogs.pasteOrDrop')],
  ];
  const list = (title: string, entries: Array<[string, string]>) => (
    <section>
      <h3>{title}</h3>
      <dl className="shortcut-list">
        {entries.map(([label, keys]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <kbd className="kbd">{keys}</kbd>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
  return (
    <Dialog
      title={t('dialogs.shortcuts.title')}
      onClose={closeDialog}
      footer={
        isMobile ? undefined : (
          <button
            type="button"
            className="button"
            onClick={() => openDialog({ kind: 'settings', section: 'shortcuts' })}
          >
            {t('shortcuts.customize')}
          </button>
        )
      }
    >
      <div className="shortcut-columns">
        {list(t('dialogs.shortcuts.everywhere'), rows(everywhere))}
        {list(t('dialogs.shortcuts.writing'), writing)}
      </div>
    </Dialog>
  );
}

function MoveDialog({ pageId }: { pageId: PageId }) {
  const { t } = useTranslation();
  const state = useWorkspace();
  const [query, setQuery] = useState('');
  const page = state.pages[pageId];
  const targets = useMemo(() => {
    const folded = foldText(query.trim());
    return flattenTree(state.pages).filter(({ page: candidate }) => {
      if (candidate.id === pageId || isDescendantOf(state.pages, candidate.id, pageId)) return false;
      return !folded || foldText(displayTitle(candidate)).includes(folded);
    });
  }, [state.pages, pageId, query]);

  if (!page) return null;
  const move = (parentId: PageId | null) => {
    if (movePage(pageId, parentId, childrenOf(state.pages, parentId).length)) {
      expandPage(parentId);
      closeDialog();
    }
  };

  return (
    <Dialog title={t('dialogs.move.titleParam', { title: displayTitle(page) })} onClose={closeDialog}>
      <input
        className="text-input"
        placeholder={t('dialogs.move.placeholder')}
        aria-label={t('dialogs.move.ariaDestination')}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        data-autofocus
      />
      <ul className="move-list" role="listbox" aria-label={t('dialogs.move.ariaList')}>
        {!query && (
          <li>
            <button
              type="button"
              className="move-target"
              disabled={page.parentId === null}
              onClick={() => move(null)}
            >
              {t('dialogs.move.topLevel')}
            </button>
          </li>
        )}
        {targets.map(({ page: target, depth }) => (
          <li key={target.id}>
            <button
              type="button"
              className="move-target"
              style={{ paddingLeft: `${12 + (query ? 0 : depth * 16)}px` }}
              disabled={target.id === page.parentId}
              onClick={() => move(target.id)}
            >
              {displayTitle(target)}
              {query && (
                <span className="link-row-path">
                  {ancestorsOf(state.pages, target.id).reverse().map(displayTitle).join(' / ')}
                </span>
              )}
            </button>
          </li>
        ))}
        {targets.length === 0 && query && <li className="muted move-empty">{t('dialogs.move.noMatches')}</li>}
      </ul>
    </Dialog>
  );
}
