import { docToPlainText } from './doc';
import { displayTitle } from './model';
import type { DocNode, PageId, PageKind, PageMeta, WorkspaceState } from './model';
import { tagMatches, tagsOf } from './tags';
import { ancestorsOf, livePages } from './tree';

export interface SearchSnippet {
  before: string;
  match: string;
  after: string;
}

export interface SearchResult {
  page: PageMeta;
  score: number;
  titleMatch: boolean;
  snippet: SearchSnippet | null;
  // every place in the page that matched, up to the number asked for, in reading order
  snippets: SearchSnippet[];
  // text to highlight when the page opens
  firstMatch: string | null;
  path: string[];
}

// documents are immutable, so cached text stays valid for the life of the object
const textCache = new WeakMap<DocNode, { raw: string; folded: string }>();

export function foldText(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// page records are immutable, so a folded title stays right for as long as its record lives
const titleCache = new WeakMap<PageMeta, string>();
function foldedTitle(page: PageMeta): string {
  let folded = titleCache.get(page);
  if (folded === undefined) {
    folded = foldText(displayTitle(page));
    titleCache.set(page, folded);
  }
  return folded;
}

function textOf(doc: DocNode | undefined): { raw: string; folded: string } {
  if (!doc) return { raw: '', folded: '' };
  let entry = textCache.get(doc);
  if (!entry) {
    const raw = docToPlainText(doc);
    // folding can change string length, so offsets are only trusted when lengths agree
    entry = { raw, folded: foldText(raw) };
    textCache.set(doc, entry);
  }
  return entry;
}

export function tokenize(query: string): string[] {
  return foldText(query)
    .split(/\s+/)
    .map((term) => term.trim())
    .filter((term) => term.length > 0)
    .slice(0, 12);
}

export interface ParsedQuery {
  // words and "quoted phrases" a page must all contain
  terms: string[];
  // -words and -"phrases" a page must not contain
  excluded: string[];
  // #tags a page must have
  tags: string[];
}

export function parseQuery(query: string): ParsedQuery {
  const parsed: ParsedQuery = { terms: [], excluded: [], tags: [] };
  for (const match of foldText(query).matchAll(/(-?)"([^"]*)"?|(\S+)/g)) {
    if (match[2] !== undefined) {
      const phrase = match[2].trim().replace(/\s+/g, ' ');
      if (phrase) (match[1] ? parsed.excluded : parsed.terms).push(phrase);
      continue;
    }
    const word = match[3]!;
    if (/^#[^#\s]+$/.test(word)) parsed.tags.push(word.slice(1));
    else if (word.length > 1 && word.startsWith('-')) parsed.excluded.push(word.slice(1));
    else parsed.terms.push(word);
  }
  parsed.terms = parsed.terms.slice(0, 12);
  return parsed;
}

// which pages a filter lets through. it is written like a search, and also takes path:folder for where a page
// is, words alone behind a -, and OR between two filters. null when there is nothing to filter by
export function pageFilter(state: WorkspaceState, query: string): ((page: PageMeta) => boolean) | null {
  const either = query
    .split(/\s+OR\s+/)
    .map((part) => {
      const paths: Array<{ path: string; out: boolean }> = [];
      const rest = part.replace(/(^|\s)(-?)path:(?:"([^"]*)"?|(\S*))/gi, (_, space, out, quoted, word) => {
        const path = foldText(quoted ?? word ?? '').trim();
        if (path) paths.push({ path, out: out === '-' });
        return space as string;
      });
      return { ...parseQuery(rest), paths };
    })
    .filter((part) => part.terms.length + part.excluded.length + part.tags.length + part.paths.length > 0);
  if (either.length === 0) return null;
  return (page) =>
    either.some(({ terms, excluded, tags, paths }) => {
      if (paths.length > 0) {
        const place = [...ancestorsOf(state.pages, page.id).reverse(), page].map(foldedTitle).join('/');
        if (paths.some(({ path, out }) => place.includes(path) === out)) return false;
      }
      const own = tags.length > 0 ? tagsOf(page, state.docs[page.id]).map(foldText) : [];
      if (!tags.every((wanted) => own.some((tag) => tagMatches(tag, wanted)))) return false;
      const title = foldedTitle(page);
      const has = (term: string) => title.includes(term) || textOf(state.docs[page.id]).folded.includes(term);
      return terms.every(has) && !excluded.some(has);
    });
}

// #tag keeps only pages with that tag, "a phrase" matches those words together, -word leaves pages out
export function searchWorkspace(
  state: WorkspaceState,
  query: string,
  limit = 50,
  snippetCount = 1,
  options: { matchCase?: boolean } = {},
): SearchResult[] {
  const { terms, excluded, tags: wantedTags } = parseQuery(query);
  if (terms.length === 0 && wantedTags.length === 0) return [];
  // with match case the words have to be there as typed, capitals and all
  const exact = options.matchCase ? caseTerms(query) : [];
  const phrase = terms.join(' ');
  const scored: Array<{
    page: PageMeta;
    score: number;
    titleMatch: boolean;
    body: { raw: string; folded: string };
    bodyTerms: string[];
  }> = [];

  for (const page of livePages(state.pages)) {
    if (wantedTags.length > 0) {
      const tags = tagsOf(page, state.docs[page.id]);
      if (!wantedTags.every((wanted) => tags.some((tag) => tagMatches(foldText(tag), wanted)))) continue;
    }
    const title = foldedTitle(page);
    const body = textOf(state.docs[page.id]);
    if (excluded.some((term) => title.includes(term) || body.folded.includes(term))) continue;
    let score = 0;
    let matchedAll = true;
    for (const term of terms) {
      const inTitle = title.includes(term);
      const inBody = body.folded.includes(term);
      if (!inTitle && !inBody) {
        matchedAll = false;
        break;
      }
      if (inTitle) score += title.startsWith(term) ? 12 : 8;
      if (inBody) score += Math.min(5, countOccurrences(body.folded, term));
    }
    if (!matchedAll) continue;
    if (exact.length) {
      const rawTitle = displayTitle(page);
      if (!exact.every((term) => rawTitle.includes(term) || body.raw.includes(term))) continue;
    }
    const titleMatch = terms.every((term) => title.includes(term));
    if (phrase && title === phrase) score += 30;
    else if (phrase && title.startsWith(phrase)) score += 15;
    if (phrase && body.folded.includes(phrase)) score += 6;
    // small recency bonus so fresh notes win ties
    score += Math.max(0, 2 - (Date.now() - page.updatedAt) / (1000 * 60 * 60 * 24 * 30));
    const bodyTerms = [
      ...(phrase && terms.length > 1 && body.folded.includes(phrase) ? [phrase] : []),
      ...terms.filter((term) => body.folded.includes(term)),
    ];
    scored.push({ page, score, titleMatch, body, bodyTerms });
  }

  // snippets and paths only for the results shown, a common word can match thousands of pages
  return scored
    .sort((a, b) => b.score - a.score || b.page.updatedAt - a.page.updatedAt)
    .slice(0, limit)
    .map(({ page, score, titleMatch, body, bodyTerms }) => {
      const snippets = makeSnippets(body, bodyTerms, Math.max(1, snippetCount));
      const snippet = snippets[0] ?? null;
      return {
        page,
        score,
        titleMatch,
        snippet,
        snippets: snippetCount > 1 ? snippets : snippets.slice(0, 1),
        firstMatch: snippet?.match ?? null,
        path: ancestorsOf(state.pages, page.id)
          .reverse()
          .map((ancestor) => displayTitle(ancestor)),
      };
    });
}

// the words and phrases to find as they were typed, without tags or left out words
function caseTerms(query: string): string[] {
  const terms: string[] = [];
  for (const match of query.matchAll(/(-?)"([^"]*)"?|(\S+)/g)) {
    if (match[1]) continue;
    const term = (match[2] ?? match[3] ?? '').trim().replace(/\s+/g, ' ');
    if (!term || (match[3] && (/^#[^#\s]+$/.test(term) || (term.length > 1 && term.startsWith('-')))))
      continue;
    terms.push(term);
  }
  return terms;
}

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1 && count < 50) {
    count++;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

// the first matches of the terms, earlier terms first, each from a different part of the page
function makeSnippets(
  body: { raw: string; folded: string },
  terms: string[],
  count: number,
): SearchSnippet[] {
  const found: Array<{ index: number; snippet: SearchSnippet; end: number }> = [];
  for (const term of terms) {
    let index = body.folded.indexOf(term);
    while (index !== -1 && found.length < count) {
      const taken = found.some((item) => index >= item.index - 60 && index <= item.end);
      if (!taken)
        found.push({ index, end: index + term.length + 60, snippet: makeSnippet(body, term, index) });
      index = body.folded.indexOf(term, index + term.length);
    }
    if (found.length >= count) break;
  }
  return found.sort((a, b) => a.index - b.index).map((item) => item.snippet);
}

function makeSnippet(
  body: { raw: string; folded: string },
  term: string,
  at = body.folded.indexOf(term),
  radius = 60,
): SearchSnippet {
  const aligned = body.raw.length === body.folded.length;
  const source = aligned ? body.raw : body.folded;
  const index = at;
  const lineStart = source.lastIndexOf('\n', index) + 1;
  const lineEndRaw = source.indexOf('\n', index + term.length);
  const lineEnd = lineEndRaw === -1 ? source.length : lineEndRaw;
  const start = Math.max(lineStart, index - radius);
  const end = Math.min(lineEnd, index + term.length + radius);
  return {
    before: (start > lineStart ? '…' : '') + source.slice(start, index).trimStart(),
    match: source.slice(index, index + term.length),
    after: source.slice(index + term.length, end).trimEnd() + (end < lineEnd ? '…' : ''),
  };
}

export function findPagesByTitle(state: WorkspaceState, query: string, limit = 8): PageMeta[] {
  const folded = foldText(query.trim());
  const pages = livePages(state.pages);
  if (!folded) {
    return [...pages]
      .sort((a, b) => (b.lastOpenedAt ?? b.updatedAt) - (a.lastOpenedAt ?? a.updatedAt))
      .slice(0, limit);
  }
  return pages
    .map((page) => ({ page, title: foldedTitle(page) }))
    .filter((entry) => entry.title.includes(folded))
    .sort(
      (a, b) =>
        Number(b.title.startsWith(folded)) - Number(a.title.startsWith(folded)) ||
        a.title.length - b.title.length,
    )
    .slice(0, limit)
    .map((entry) => entry.page);
}

export function pageIdByTitle(state: WorkspaceState, title: string, kind?: PageKind): PageId | null {
  const folded = foldText(title.trim());
  const match = livePages(state.pages).find(
    (page) => foldedTitle(page) === folded && (!kind || page.kind === kind),
  );
  return match?.id ?? null;
}

// a written [[target]] to a page: by title, by file name, or by the last part of a path. a canvas and a base are
// named with their extension, which tells them from a page of the same name
export function resolveLinkTarget(state: WorkspaceState, target: string): PageId | null {
  const [, name = '', extension = ''] = /^(.*?)(?:\.(md|canvas|base))?$/is.exec(target.trim()) ?? [];
  if (!name) return null;
  const last = name.split('/').pop() ?? name;
  const kind = extension.toLowerCase();
  if (kind === 'canvas' || kind === 'base') {
    const own = pageIdByTitle(state, name, kind) ?? pageIdByTitle(state, last, kind);
    if (own || kind === 'base') return own;
  }
  return pageIdByTitle(state, name) ?? pageIdByTitle(state, last);
}
