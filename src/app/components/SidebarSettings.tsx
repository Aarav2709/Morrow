// what the sidebar shows, in which order and how: its links, its sections and the sections you made
import { ArrowDown, ArrowUp, GripVertical, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from '../i18n';
import type { TranslationKey } from '../i18n';
import {
  setPreferences,
  SIDEBAR_FIXED,
  SIDEBAR_MODULES,
  sidebarGroupOf,
  tidySidebarOrder,
  usePreferences,
} from '../platform/preferences';
import type { SidebarGroup, SidebarItem, SidebarModule } from '../platform/preferences';
import {
  addSection,
  moveSection,
  removeSection,
  updateSection,
  useSidebarSections,
} from '../sidebarSections';
import { Switch } from './primitives';
import { SettingRow, SettingsGroup } from './SettingsRows';

export function SidebarSettings() {
  const { t } = useTranslation();
  const prefs = usePreferences();
  const [dragging, setDragging] = useState<SidebarItem | null>(null);
  const label = (item: SidebarItem): string => {
    switch (item) {
      case 'search':
        return t('common.search');
      case 'home':
        return t('settings.general.startPages.home');
      case 'daily':
        return t('journal.title');
      case 'templates':
        return t('dialogs.templates');
      case 'files':
        return t('files.title');
      case 'custom':
        return t('sidebar.customSections');
      case 'pages':
        return t('sidebar.pagesHeading');
      case 'settings':
        return t('settings.title');
      case 'assistant':
        return t('settings.sections.assistant');
      default:
        return t(`sidebar.${item}` as TranslationKey);
    }
  };
  // an item moves within its own group, before the one it is dropped on or a step up or down
  const move = (item: SidebarItem, to: SidebarItem | number) => {
    const order = prefs.sidebarOrder.filter((other) => other !== item);
    const group = sidebarGroupOf(item);
    const members = order.filter((other) => sidebarGroupOf(other) === group);
    let target: SidebarItem | undefined;
    if (typeof to === 'number') {
      const index = prefs.sidebarOrder.filter((other) => sidebarGroupOf(other) === group).indexOf(item) + to;
      if (index < 0 || index > members.length) return;
      target = members[index];
      if (!target) {
        const last = members[members.length - 1];
        order.splice(last ? order.indexOf(last) + 1 : order.length, 0, item);
        setPreferences({ sidebarOrder: tidySidebarOrder(order) });
        return;
      }
    } else target = to;
    if (!target || sidebarGroupOf(target) !== group) return;
    order.splice(order.indexOf(target), 0, item);
    setPreferences({ sidebarOrder: tidySidebarOrder(order) });
  };
  const groups: Array<[SidebarGroup, string]> = [
    ['top', t('settings.sidebar.groupTop')],
    ['sections', t('settings.sidebar.groupSections')],
    ['bottom', t('settings.sidebar.groupBottom')],
  ];
  return (
    <>
      <SettingsGroup>
        <SettingRow label={t('settings.sidebar.peek')} help={t('settings.sidebar.peekHelp')}>
          <Switch
            label={t('settings.sidebar.peek')}
            checked={prefs.sidebarPeek}
            onChange={(sidebarPeek) => setPreferences({ sidebarPeek })}
          />
        </SettingRow>
      </SettingsGroup>
      {groups.map(([group, title]) => (
        <SettingsGroup key={group} title={title}>
          {group !== 'sections' && (
            <SettingRow
              label={t('settings.sidebar.icons')}
              help={group === 'top' ? t('settings.sidebar.iconsTopHelp') : t('settings.sidebar.iconsHelp')}
            >
              <Switch
                label={`${title}, ${t('settings.sidebar.icons')}`}
                checked={prefs.sidebarIcons[group]}
                onChange={(icons) =>
                  setPreferences({ sidebarIcons: { ...prefs.sidebarIcons, [group]: icons } })
                }
              />
            </SettingRow>
          )}
          {prefs.sidebarOrder
            .filter((item) => sidebarGroupOf(item) === group && item !== 'assistant')
            .map((item) => {
              const fixed = SIDEBAR_FIXED.includes(item);
              const module = (SIDEBAR_MODULES as readonly string[]).includes(item)
                ? (item as SidebarModule)
                : null;
              return (
                <div
                  key={item}
                  className={`settings-row sidebar-layout-row${dragging === item ? ' is-dragging' : ''}`}
                  onDragOver={(event) => {
                    if (dragging && sidebarGroupOf(dragging) === group) event.preventDefault();
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (dragging && dragging !== item) move(dragging, item);
                    setDragging(null);
                  }}
                >
                  <button
                    type="button"
                    className="icon-button small drag-grip"
                    draggable
                    aria-label={t('settings.sidebar.moveAria', { name: label(item) })}
                    title={t('settings.sidebar.moveHint')}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('text/plain', item);
                      setDragging(item);
                    }}
                    onDragEnd={() => setDragging(null)}
                    onKeyDown={(event) => {
                      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                      event.preventDefault();
                      move(item, event.key === 'ArrowUp' ? -1 : 1);
                    }}
                  >
                    <GripVertical size={14} />
                  </button>
                  <span className="settings-row-label sidebar-layout-label">{label(item)}</span>
                  <Switch
                    label={t('settings.sidebar.show', { name: label(item) })}
                    checked={fixed || (module !== null && !prefs.hiddenModules.includes(module))}
                    disabled={fixed || module === null}
                    onChange={(show) =>
                      module &&
                      setPreferences({
                        hiddenModules: show
                          ? prefs.hiddenModules.filter((other) => other !== module)
                          : [...prefs.hiddenModules, module],
                      })
                    }
                  />
                </div>
              );
            })}
        </SettingsGroup>
      ))}
      <CustomSections />
      <p className="muted small settings-note">{t('settings.sidebar.conditionalHelp')}</p>
    </>
  );
}

// sections of your own in the sidebar, named, shown or hidden and put in order here, filled from a page's
// menu with Add to a sidebar section
function CustomSections() {
  const { t } = useTranslation();
  const sections = useSidebarSections();
  return (
    <SettingsGroup title={t('sidebar.customSections')} help={t('settings.sidebar.customHelp')}>
      {sections.map((section, index) => (
        <div key={section.id} className="settings-row sidebar-layout-row">
          <input
            className="text-input small settings-input sidebar-layout-label"
            aria-label={t('settings.sidebar.sectionName')}
            defaultValue={section.name}
            onBlur={(event) => {
              const name = event.target.value.trim();
              if (name && name !== section.name) void updateSection(section.id, { name });
            }}
            onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
          />
          <span className="muted small">
            {t('settings.sidebar.sectionPages', { count: section.pages.length })}
          </span>
          <button
            type="button"
            className="icon-button small"
            aria-label={t('editor.moveUp')}
            title={t('editor.moveUp')}
            disabled={index === 0}
            onClick={() => void moveSection(section.id, -1)}
          >
            <ArrowUp size={14} />
          </button>
          <button
            type="button"
            className="icon-button small"
            aria-label={t('editor.moveDown')}
            title={t('editor.moveDown')}
            disabled={index === sections.length - 1}
            onClick={() => void moveSection(section.id, 1)}
          >
            <ArrowDown size={14} />
          </button>
          <Switch
            label={t('settings.sidebar.show', { name: section.name })}
            checked={!section.hidden}
            onChange={(show) => void updateSection(section.id, { hidden: !show })}
          />
          <button
            type="button"
            className="icon-button small"
            aria-label={t('settings.sidebar.deleteSection', { name: section.name })}
            title={t('settings.sidebar.deleteSection', { name: section.name })}
            onClick={() => void removeSection(section.id)}
          >
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <SettingRow label={t('settings.sidebar.addSection')} help={t('settings.sidebar.addSectionHelp')}>
        <button
          type="button"
          className="button small"
          onClick={() => void addSection(t('pageMenu.newSectionName'))}
        >
          {t('pageMenu.newSection')}
        </button>
      </SettingRow>
    </SettingsGroup>
  );
}
