import { useState } from 'react';
import { foldText } from '../../core/search';
import { allActions } from '../actions';
import type { Action } from '../actions';
import { useTranslation } from '../i18n';
import type { TranslationKey } from '../i18n';
import { setPreferences, usePreferences } from '../platform/preferences';
import { commandName, shortcutOf, WRITING } from '../shortcuts';
import type { Command } from '../shortcuts';
import { confirmAction } from '../ui';
import { SettingRow, SettingsGroup } from './SettingsRows';
import { ShortcutButton } from './ShortcutButton';

const GROUPS: Array<[Action['group'], TranslationKey]> = [
  ['General', 'shortcuts.groups.general'],
  ['Page', 'shortcuts.groups.page'],
  ['View', 'shortcuts.groups.view'],
  ['Data', 'shortcuts.groups.data'],
];

// every command with the keys that run it. each can be put on other keys, and the many that came with none can
// be given some
export function ShortcutSettings() {
  const { t } = useTranslation();
  const { shortcuts, assistant } = usePreferences();
  const [query, setQuery] = useState('');
  const wanted = foldText(query.trim());
  const matches = (command: Command) =>
    !wanted ||
    foldText(commandName(command)).includes(wanted) ||
    shortcutOf(command.id).toLowerCase().includes(wanted);
  // nothing of the assistant shows until it is turned on
  const actions = allActions().filter((action) => assistant || !/^(?:assistant|acp)\./.test(action.id));
  const groups = [
    ...GROUPS.map(([group, title]) => ({
      title: t(title),
      commands: actions.filter((action) => action.group === group && matches(action)) as Command[],
    })),
    { title: t('dialogs.shortcuts.writing'), commands: WRITING.filter(matches) },
  ].filter((group) => group.commands.length > 0);
  return (
    <div className="shortcut-settings">
      <div className="shortcut-settings-head">
        <input
          type="search"
          className="text-input small"
          placeholder={t('shortcuts.find')}
          aria-label={t('shortcuts.find')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {Object.keys(shortcuts).length > 0 && (
          <button
            type="button"
            className="button small"
            onClick={() =>
              confirmAction({
                title: t('shortcuts.resetAllTitle'),
                body: t('shortcuts.resetAllBody'),
                confirmLabel: t('shortcuts.resetAllButton'),
                onConfirm: () => setPreferences({ shortcuts: {} }),
              })
            }
          >
            {t('shortcuts.resetAll')}
          </button>
        )}
      </div>
      {groups.length === 0 && <p className="muted">{t('shortcuts.nothingFound')}</p>}
      {groups.map((group) => (
        <SettingsGroup key={group.title} title={group.title}>
          {group.commands.map((command) => (
            <SettingRow key={command.id} label={commandName(command)}>
              <ShortcutButton id={command.id} />
            </SettingRow>
          ))}
        </SettingsGroup>
      ))}
    </div>
  );
}
