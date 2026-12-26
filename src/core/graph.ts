// the graph of pages joined by links, used by the graph view
import { pagesInCanvas, canvasFromDoc } from './canvas';
import { fileIdsInDoc, walk } from './doc';
import { linksInDoc } from './links';
import { displayTitle } from './model';
import type { DocNode, PageId, WorkspaceState } from './model';
import { foldText, pageFilter, resolveLinkTarget } from './search';
import { tagsOf } from './tags';
import { activePages, ancestorsOf } from './tree';

export interface GraphNode {
  id: string;
  label: string;
  // a file is a picture or an attachment, missing a page that is linked to and does not exist yet
  kind: 'page' | 'tag' | 'file' | 'missing';
  pageId: PageId | null;
  degree: number;
  // the top level page this node sits under, the graph colours each section differently
  group: string;
}

export interface GraphLink {
  source: string;
  target: string;
  kind: 'link' | 'child' | 'tag' | 'file';
  // both pages link to each other
  both?: true;
}

export interface GraphOptions {
  tags: boolean;
  hierarchy: boolean;
  orphans: boolean;
  files: boolean;
  missing: boolean;
  // leaves only the pages it lets through, written like a search
  filter: string;
  // only pages within depth links of this page
  focus: PageId | null;
  depth: number;
}

export const DEFAULT_GRAPH_OPTIONS: GraphOptions = {
  tags: false,
  hierarchy: false,
  orphans: true,
  files: false,
  missing: false,
  filter: '',
  focus: null,
  depth: 1,
};

const missingCache = new WeakMap<DocNode, string[]>();
function missingTargets(doc: DocNode): string[] {
  let found = missingCache.get(doc);
  if (!found) {
    const targets = new Set<string>();
    walk(doc, (node) => {
      if (node.type === 'pageLink' && !node.attrs?.id && typeof node.attrs?.target === 'string')
        targets.add(node.attrs.target);
    });
    missingCache.set(doc, (found = [...targets].filter(Boolean)));
  }
  return found;
}

export interface Graph {
  nodes: GraphNode[];
  links: GraphLink[];
}

const alike = <T extends object>(a: T, b: T) =>
  (Object.keys({ ...a, ...b }) as Array<keyof T>).every((key) => a[key] === b[key]);

// whether two graphs show the same. most changes to a vault, such as typing in a page, change nothing in it
export function sameGraph(a: Graph, b: Graph): boolean {
  return (
    a.nodes.length === b.nodes.length &&
    a.links.length === b.links.length &&
    a.nodes.every((node, index) => alike(node, b.nodes[index]!)) &&
    a.links.every((link, index) => alike(link, b.links[index]!))
  );
}

export function buildGraph(state: WorkspaceState, options: GraphOptions): Graph {
  const passes = pageFilter(state, options.filter);
  const pages = activePages(state.pages).filter(
    (page) => !passes || page.id === options.focus || passes(page),
  );
  const live = new Set(pages.map((page) => page.id));
  const nodes = new Map<string, GraphNode>();
  const links: GraphLink[] = [];
  const seen = new Map<string, GraphLink>();
  const addLink = (source: string, target: string, kind: GraphLink['kind']) => {
    if (source === target) return;
    const key = source < target ? `${source}|${target}` : `${target}|${source}`;
    const known = seen.get(key);
    if (known) {
      if (kind === 'link' && known.kind === 'link' && known.source === target) known.both = true;
      return;
    }
    const link: GraphLink = { source, target, kind };
    seen.set(key, link);
    links.push(link);
  };
  const addNode = (id: string, label: string, kind: GraphNode['kind']) => {
    if (!nodes.has(id)) nodes.set(id, { id, label, kind, pageId: null, degree: 0, group: id });
  };
  const rootOf = (id: PageId) => {
    const chain = ancestorsOf(state.pages, id);
    return chain.length ? chain[chain.length - 1]!.id : id;
  };
  for (const page of pages) {
    nodes.set(page.id, {
      id: page.id,
      label: displayTitle(page),
      kind: 'page',
      pageId: page.id,
      degree: 0,
      group: rootOf(page.id),
    });
  }
  for (const page of pages) {
    const doc = state.docs[page.id];
    if (!doc) continue;
    if (page.kind === 'canvas')
      for (const target of pagesInCanvas(canvasFromDoc(doc)))
        if (live.has(target)) addLink(page.id, target, 'link');
    for (const link of linksInDoc(doc)) if (live.has(link.targetId)) addLink(page.id, link.targetId, 'link');
    for (const target of missingTargets(doc)) {
      const id = resolveLinkTarget(state, target);
      if (id) {
        if (live.has(id)) addLink(page.id, id, 'link');
      } else if (options.missing) {
        const label = target.split('/').pop() || target;
        const missing = `?${foldText(label)}`;
        addNode(missing, label, 'missing');
        addLink(page.id, missing, 'link');
      }
    }
    if (options.files) {
      const files =
        page.kind === 'canvas'
          ? canvasFromDoc(doc).nodes.flatMap((node) => (node.type === 'file' ? [node.file] : []))
          : fileIdsInDoc(doc);
      for (const file of files) {
        if (!file) continue;
        addNode(`file:${file}`, file.split('/').pop()!, 'file');
        addLink(page.id, `file:${file}`, 'file');
      }
    }
    if (options.hierarchy && page.parentId && live.has(page.parentId))
      addLink(page.parentId, page.id, 'child');
    if (options.tags) {
      for (const tag of tagsOf(page, doc)) {
        const id = `#${tag.toLowerCase()}`;
        addNode(id, `#${tag}`, 'tag');
        addLink(page.id, id, 'tag');
      }
    }
  }
  for (const link of links) {
    nodes.get(link.source)!.degree++;
    nodes.get(link.target)!.degree++;
  }
  let kept = [...nodes.values()];
  if (options.focus && nodes.has(options.focus)) {
    const near = new Set([options.focus]);
    for (let step = 0; step < Math.max(1, options.depth); step++) {
      const next: string[] = [];
      for (const link of links) {
        if (near.has(link.source)) next.push(link.target);
        else if (near.has(link.target)) next.push(link.source);
      }
      for (const id of next) near.add(id);
    }
    kept = kept.filter((node) => near.has(node.id));
  } else if (!options.orphans) kept = kept.filter((node) => node.degree > 0);
  const ids = new Set(kept.map((node) => node.id));
  return { nodes: kept, links: links.filter((link) => ids.has(link.source) && ids.has(link.target)) };
}
