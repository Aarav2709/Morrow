import { ChevronDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import { displayTitle } from '../../core/model';
import type { PageId, PageMeta, WorkspaceState } from '../../core/model';
import { activePages, ancestorsOf, foldersOf } from '../../core/tree';
import { t, useTranslation } from '../i18n';
import { useWorkspace } from '../workspace';
import { SearchPicker } from './SearchPicker';
import type { PickerOption } from './SearchPicker';
import { pageIcon, PageIcon } from './Sidebar';

// the pages to pick from in a list, each with the place it is in, as two can have the same name
export function pageOptions(
  pages: WorkspaceState['pages'],
  wanted: (page: PageMeta, above: PageMeta[]) => boolean,
  foldersFirst = false,
): PickerOption[] {
  const folders = foldersFirst ? foldersOf(pages) : new Set<PageId>();
  return activePages(pages)
    .flatMap((page) => {
      const above = ancestorsOf(pages, page.id);
      if (!wanted(page, above)) return [];
      return {
        value: page.id,
        label: displayTitle(page),
        icon: pageIcon(page),
        detail: above.reverse().map(displayTitle).join(' / '),
      };
    })
    .sort(
      (a, b) => Number(folders.has(b.value)) - Number(folders.has(a.value)) || a.label.localeCompare(b.label),
    );
}

// a page picked for something in the settings, with the list to pick another from. none names what happens
// without one, where that can be picked too
export function PageChoice({
  value,
  label,
  none,
  asks = false,
  foldersFirst = false,
  wanted,
  onPick,
}: {
  value: PageId | null;
  label: string;
  none?: string;
  // the list is open at once
  asks?: boolean;
  foldersFirst?: boolean;
  wanted: (page: PageMeta, above: PageMeta[]) => boolean;
  onPick: (id: PageId | null) => void;
}) {
  useTranslation();
  const { pages } = useWorkspace();
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(asks);
  const picked = value ? activePages(pages).find((page) => page.id === value) : undefined;
  const options = useMemo(
    () =>
      open
        ? [...(none ? [{ value: '', label: none }] : []), ...pageOptions(pages, wanted, foldersFirst)]
        : [],
    [open, none, pages, wanted, foldersFirst],
  );
  return (
    <>
      <button
        ref={setButton}
        type="button"
        className="button small page-choice"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${picked ? displayTitle(picked) : (none ?? t('common.choosePage'))}`}
        onClick={() => setOpen(!open)}
      >
        {picked && <PageIcon page={picked} />}
        <span>{picked ? displayTitle(picked) : (none ?? t('common.choosePage'))}</span>
        <ChevronDown size={12} />
      </button>
      {open && button && (
        <SearchPicker
          anchor={button}
          label={label}
          placeholder={t('dialogs.move.placeholder')}
          value={picked?.id ?? ''}
          options={options}
          onPick={(id) => onPick(id || null)}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
