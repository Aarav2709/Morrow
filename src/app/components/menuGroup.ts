import type { LucideIcon } from 'lucide-react';
import type { MenuEntry } from './Menu';

// rows of one kind behind one row that opens them beside the menu, so a long menu stays short enough to scan. a row
// on its own needs no group. with ticked the group has a tick when one of its rows does
export function menuGroup(label: string, icon: LucideIcon, rows: MenuEntry[], ticked = false): MenuEntry[] {
  if (rows.length < 2) return rows;
  const checked = ticked && rows.some((row) => 'checked' in row && row.checked);
  return [{ label, icon, ...(checked ? { checked } : {}), submenu: rows }];
}
