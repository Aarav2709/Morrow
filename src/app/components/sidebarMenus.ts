// what a right click on a part of the sidebar itself offers, the pages in it have their page menu
import { ArrowDown, ArrowUp, ChevronsDownUp, EyeOff, FileUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { t } from '../i18n';
import { importMarkdown } from '../importFiles';
import { createPage } from '../operations';
import { getPreferences, setPreferences, SIDEBAR_MODULES } from '../platform/preferences';
import type { SidebarItem, SidebarModule } from '../platform/preferences';
import { routeHash } from '../router';
import type { Route } from '../router';
import {
  addPageToSection,
  getSidebarSections,
  moveSection,
  removeSection,
  restoreSection,
  updateSection,
} from '../sidebarSections';
import type { SidebarSection } from '../sidebarSections';
import { toast } from '../ui';
import type { MenuEntry } from './Menu';
import { newInsideEntries, openElsewhereEntries } from './pageMenu';

const undo = (run: () => void) => ({ action: { label: t('toasts.undo'), run } });

function hideEntry(item: SidebarItem, name: string): MenuEntry[] {
  if (!(SIDEBAR_MODULES as readonly string[]).includes(item)) return [];
  const module = item as SidebarModule;
  return [
    {
      label: t('sidebar.hideItem'),
      icon: EyeOff,
      onSelect: () => {
        setPreferences({ hiddenModules: [...getPreferences().hiddenModules, module] });
        toast(
          t('sidebar.itemHidden', { name }),
          undo(() =>
            setPreferences({
              hiddenModules: getPreferences().hiddenModules.filter((other) => other !== module),
            }),
          ),
        );
      },
    },
  ];
}

// search, home, tasks and the rest of the list at the top and the bottom
export function navItemEntries(item: SidebarItem, name: string, route?: Route): MenuEntry[] {
  const open = route ? openElsewhereEntries(routeHash(route)) : [];
  const hide = hideEntry(item, name);
  return [...open, ...(open.length > 0 && hide.length > 0 ? [{ separator: true as const }] : []), ...hide];
}

export function favoritesEntries(): MenuEntry[] {
  return hideEntry('favorites', t('sidebar.favorites'));
}

// Pages as a whole, by its name or the empty space of the sidebar
export function pagesEntries(): MenuEntry[] {
  return [
    ...newInsideEntries(null),
    { separator: true },
    { label: t('sidebar.import'), icon: FileUp, onSelect: () => void importMarkdown() },
    {
      label: t('sidebar.collapseAll'),
      icon: ChevronsDownUp,
      onSelect: () => setPreferences({ expanded: [] }),
    },
  ];
}

// a section of your own
export function sectionEntries(section: SidebarSection, rename: () => void): MenuEntry[] {
  const all = getSidebarSections();
  const index = all.findIndex((item) => item.id === section.id);
  return [
    {
      label: t('pageMenu.newPage'),
      icon: Plus,
      onSelect: () => {
        const id = createPage();
        if (id) void addPageToSection(section.id, id);
      },
    },
    { separator: true },
    { label: t('pageMenu.rename'), icon: Pencil, onSelect: rename },
    {
      label: t('editor.moveUp'),
      icon: ArrowUp,
      disabled: index <= 0,
      onSelect: () => void moveSection(section.id, -1),
    },
    {
      label: t('editor.moveDown'),
      icon: ArrowDown,
      disabled: index === all.length - 1,
      onSelect: () => void moveSection(section.id, 1),
    },
    {
      label: t('sidebar.hideItem'),
      icon: EyeOff,
      onSelect: () => {
        void updateSection(section.id, { hidden: true });
        toast(
          t('sidebar.itemHidden', { name: section.name }),
          undo(() => void updateSection(section.id, { hidden: false })),
        );
      },
    },
    { separator: true },
    {
      label: t('sidebar.deleteSection'),
      icon: Trash2,
      danger: true,
      // only the section goes, its pages show under Pages again
      onSelect: () => {
        void removeSection(section.id);
        toast(
          t('sidebar.sectionDeleted', { name: section.name }),
          undo(() => void restoreSection(section, index)),
        );
      },
    },
  ];
}
