import { useEffect } from 'react';
import { closeContextMenu, startContextMenus, useContextMenu } from '../contextMenu';
import { t } from '../i18n';
import { Menu } from './Menu';
import { placedPageEntries } from './pageMenu';

export function ContextMenu() {
  const shown = useContextMenu();
  useEffect(
    () =>
      startContextMenus((id) => {
        const entries = placedPageEntries(id);
        return entries.length > 0 ? { label: t('pageMenu.pageOptions'), entries } : null;
      }),
    [],
  );
  if (!shown) return null;
  return <Menu anchor={shown.at} label={shown.label} entries={shown.entries} onClose={closeContextMenu} />;
}
