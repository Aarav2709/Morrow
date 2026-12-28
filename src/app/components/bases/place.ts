// what everything drawn in one base shares, and what a click on a page or a file in it does
import { createContext, useContext } from 'react';
import type { BaseError } from '../../../core/bases/expression';
import type { Vault } from '../../../core/bases/vault';
import type { PageId } from '../../../core/model';
import { showContextMenu } from '../../contextMenu';
import { t } from '../../i18n';
import { openRow } from '../../openRow';
import { routeHash } from '../../router';
import { fileEntries, showFile } from '../FileViewer';

export interface BasePlace {
  vault: Vault;
  // the pages in it can be changed
  editable: boolean;
  // the files among its rows, so that a picture opened from one is followed by the others
  files: string[];
  // its pictures on the web have been asked for
  web: boolean;
}

export const BaseContext = createContext<BasePlace | null>(null);

export function useBasePlace(): BasePlace {
  const place = useContext(BaseContext);
  if (!place) throw new Error('A value of a base outside of one.');
  return place;
}

// what is wrong with a base or one of its formulas, in the reader's language
export const problemText = (error: BaseError): string =>
  t(`bases.problems.${error.problem}`, { source: error.about.source ?? '', name: error.about.name ?? '' });

// where a page opens is up to its database. ctrl, the middle button and a right click are dealt with for every
// page there is, by its data-page-id
export function pageProps(id: PageId) {
  return {
    href: routeHash({ name: 'page', id, find: null }),
    'data-page-id': id,
    onClick: (event: React.MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      openRow(id);
    },
  };
}

export function fileProps(path: string, { files, editable }: BasePlace) {
  const show = () => showFile(path, files.includes(path) ? files : [path], editable);
  return {
    onClick: (event: React.MouseEvent) => {
      event.stopPropagation();
      show();
    },
    onContextMenu: (event: React.MouseEvent) => {
      event.stopPropagation();
      showContextMenu(event, path, fileEntries(path, show));
    },
  };
}
