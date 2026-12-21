import { findDatabaseOf } from '../core/database';
import type { PageId } from '../core/model';
import { openPage, routeHash } from './router';
import { getTabs, openBeside, openPeek } from './tabs';
import { getState } from './workspace';

// a row opens where its database says. a small screen has no room beside or around it, there it is a page like
// any other
export function openRow(id: PageId): void {
  const state = getState();
  const page = state.pages[id];
  const openIn = page ? findDatabaseOf(state, page)?.database?.openIn : undefined;
  const hash = routeHash({ name: 'page', id, find: null });
  if (!openIn || matchMedia('(max-width: 800px)').matches) openPage(id);
  else if (openIn === 'center') openPeek(hash);
  // a database that is the page on the side itself has no other side
  else if (getTabs().pane === 'side') openPage(id);
  else openBeside(hash);
}
