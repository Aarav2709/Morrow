import { useMemo, useSyncExternalStore } from 'react';
import type { PageId } from '../core/model';
import { activeHash, closePeek, getTabs, showInMain, showInSide, subscribeTabs } from './tabs';
import type { PaneId } from './tabs';

export type Route =
  | { name: 'home' }
  // anchor is a heading or ^block id to scroll to once the page opens
  | { name: 'page'; id: PageId; find: string | null; anchor?: string | null }
  // day opens the calendar on that day, event is an event on it from another app's calendar, its calendar's id
  // and its own, to open as well
  | { name: 'tasks'; day?: string | null; event?: string | null }
  | { name: 'notifications' }
  | { name: 'templates' }
  | { name: 'journal' }
  | { name: 'trash' }
  | { name: 'archive' }
  | { name: 'files' }
  | { name: 'tags' }
  | { name: 'tag'; tag: string }
  | { name: 'graph'; focus: PageId | null }
  // deck is a page whose cards, with those of the pages inside it, are studied on their own
  | { name: 'review'; deck?: PageId | null }
  | { name: 'search'; query: string }
  | { name: 'agent'; sessionId?: string | null };

export function parseRoute(hash: string): Route {
  const [path = '', query = ''] = hash.replace(/^#/, '').split('?');
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'page' && parts[1]) {
    const params = new URLSearchParams(query);
    const find = params.get('find');
    const anchor = params.get('anchor');
    return { name: 'page', id: decodeURIComponent(parts[1]), find: find || null, anchor: anchor || null };
  }
  if (parts[0] === 'tasks') {
    const params = new URLSearchParams(query);
    const day = params.get('day');
    if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return { name: 'tasks' };
    return { name: 'tasks', day, event: params.get('event') || null };
  }
  if (parts[0] === 'notifications') return { name: 'notifications' };
  if (parts[0] === 'templates') return { name: 'templates' };
  if (parts[0] === 'journal') return { name: 'journal' };
  if (parts[0] === 'trash') return { name: 'trash' };
  if (parts[0] === 'archive') return { name: 'archive' };
  if (parts[0] === 'files') return { name: 'files' };
  if (parts[0] === 'tags' && parts[1])
    return { name: 'tag', tag: decodeURIComponent(parts.slice(1).join('/')) };
  if (parts[0] === 'tags') return { name: 'tags' };
  if (parts[0] === 'review') return { name: 'review', deck: parts[1] ? decodeURIComponent(parts[1]) : null };
  if (parts[0] === 'search') return { name: 'search', query: new URLSearchParams(query).get('q') ?? '' };
  if (parts[0] === 'graph') return { name: 'graph', focus: parts[1] ? decodeURIComponent(parts[1]) : null };
  if (parts[0] === 'agent')
    return { name: 'agent', sessionId: parts[1] ? decodeURIComponent(parts[1]) : null };
  return { name: 'home' };
}

export function routeHash(route: Route): string {
  switch (route.name) {
    case 'page': {
      const params = new URLSearchParams();
      if (route.find) params.set('find', route.find);
      if (route.anchor) params.set('anchor', route.anchor);
      const query = params.toString();
      return `#/page/${encodeURIComponent(route.id)}${query ? `?${query}` : ''}`;
    }
    case 'tasks': {
      if (!route.day) return '#/tasks';
      const params = new URLSearchParams({ day: route.day });
      if (route.event) params.set('event', route.event);
      return `#/tasks?${params.toString()}`;
    }
    case 'notifications':
      return '#/notifications';
    case 'templates':
      return '#/templates';
    case 'journal':
      return '#/journal';
    case 'trash':
      return '#/trash';
    case 'archive':
      return '#/archive';
    case 'files':
      return '#/files';
    case 'tags':
      return '#/tags';
    case 'tag':
      return `#/tags/${route.tag.split('/').map(encodeURIComponent).join('/')}`;
    case 'review':
      return route.deck ? `#/review/${encodeURIComponent(route.deck)}` : '#/review';
    case 'search':
      return route.query ? `#/search?q=${encodeURIComponent(route.query)}` : '#/search';
    case 'graph':
      return route.focus ? `#/graph/${encodeURIComponent(route.focus)}` : '#/graph';
    case 'agent':
      return route.sessionId ? `#/agent/${encodeURIComponent(route.sessionId)}` : '#/agent';
    default:
      return '#/';
  }
}

// goes to the side of a split tab that was used last, or the one named. a window open over the page closes
export function navigate(route: Route, options: { replace?: boolean; pane?: PaneId } = {}): void {
  const hash = routeHash(route);
  const pane = options.pane ?? getTabs().pane;
  closePeek();
  if (pane === 'side' && getTabs().tabs.find((tab) => tab.id === getTabs().active)?.side) {
    showInSide(hash, options.replace);
    return;
  }
  showInMain(hash, options.replace);
}

export function openPage(id: PageId, find: string | null = null, anchor: string | null = null): void {
  navigate({ name: 'page', id, find, anchor });
}

let cachedHash = '';
let cachedRoute: Route = { name: 'home' };

function snapshot(): Route {
  const hash = window.location.hash;
  if (hash !== cachedHash) {
    cachedHash = hash;
    cachedRoute = parseRoute(hash);
  }
  return cachedRoute;
}

export function useRoute(): Route {
  return useSyncExternalStore((listener) => {
    window.addEventListener('hashchange', listener);
    return () => window.removeEventListener('hashchange', listener);
  }, snapshot);
}

// the place shown where navigation goes, the side of a split tab when that side is in use
export function useActiveRoute(): Route {
  const hash = useSyncExternalStore((listener) => {
    window.addEventListener('hashchange', listener);
    const stop = subscribeTabs(listener);
    return () => {
      window.removeEventListener('hashchange', listener);
      stop();
    };
  }, activeHash);
  return useMemo(() => parseRoute(hash), [hash]);
}

export function activeRoute(): Route {
  return parseRoute(activeHash());
}
