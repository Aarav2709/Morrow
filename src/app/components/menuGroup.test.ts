import { Copy } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import type { MenuEntry } from './Menu';
import { menuGroup } from './menuGroup';

const row = (label: string, checked?: boolean): MenuEntry => ({
  label,
  onSelect: () => {},
  ...(checked === undefined ? {} : { checked }),
});

describe('rows of a menu in a group', () => {
  it('opens beside the menu, and stays a plain row when there is only one', () => {
    const rows = [row('One'), row('Two', true)];
    expect(menuGroup('Both', Copy, rows)).toEqual([{ label: 'Both', icon: Copy, submenu: rows }]);
    expect(menuGroup('Both', Copy, rows, true)).toEqual([
      { label: 'Both', icon: Copy, checked: true, submenu: rows },
    ]);
    expect(menuGroup('Both', Copy, [rows[0]!], true)).toEqual([rows[0]]);
    expect(menuGroup('Both', Copy, [])).toEqual([]);
  });
});
