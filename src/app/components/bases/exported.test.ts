// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { showsBase } from '../../../core/bases/page';
import { docToDocx } from '../../../core/docx';
import { displayTitle } from '../../../core/model';
import type { DocNode } from '../../../core/model';
import { buildSite, docToHtml } from '../../../core/site';
import { MemoryVault } from '../../../storage/memoryVault';
import { WorkspaceSession } from '../../../storage/session';
import { VaultRepository } from '../../../storage/vaultRepository';
import { newId } from '../../platform/files';
import { getState, setSession } from '../../workspace';
import { formatDay } from '../database/PropertyValue';
import { drawnDocs } from './exported';

const BOOKS = `filters: file.hasTag("book")
formulas:
  half: pages / 2
  wrong: pages.nothing()
properties:
  note.author:
    displayName: Written by
views:
  - type: table
    name: All
    order: [file.name, author, pages, formula.half, formula.wrong, read, started, site, tags]
    sort:
      - property: pages
        direction: DESC
    summaries:
      pages: Sum
  - type: cards
    name: By status
    order: [file.name]
    groupBy:
      property: status
      direction: ASC
  - type: list
    name: Words
    markers: number
    order: [file.name, author]
    separator: " by "
  - type: table
    name: Broken
    filters: pages >
`;

const open = async (files: Record<string, string>) => {
  const opened = await WorkspaceSession.open(new VaultRepository(new MemoryVault(files), newId), {
    delayMs: 0,
  });
  if (!opened.ok) throw new Error(opened.error);
  setSession(opened.value);
};
const titled = (title: string) => Object.values(getState().pages).find((page) => page.title === title)!;
const drawn = async (title: string): Promise<DocNode> =>
  (await drawnDocs(getState(), [titled(title).id])).get(titled(title).id)!;
const html = (doc: DocNode) =>
  docToHtml(doc, {
    href: (id) => `${displayTitle(getState().pages[id]!)}.html`,
    assetPath: (id) => id,
    titleOf: (id) => displayTitle(getState().pages[id]!),
    renderMath: undefined,
    toFile: true,
  })
    // what the tables look like is another matter
    .replace(/ class="[^"]*"| dir="auto"/g, '');

describe('bases in a file', () => {
  beforeEach(async () => {
    await open({
      'Dune.md':
        '---\ntags: [book, scifi]\nauthor: "[[Frank Herbert]]"\npages: 612\nread: true\nstatus: done\nstarted: 2026-01-05\nsite: https://example.com/dune\n---\nx\n',
      'Emma.md': '---\ntags: [book]\nauthor: Jane Austen\npages: 474\nread: false\n---\nx\n',
      'Frank Herbert.md': 'x\n',
      'Books.base': BOOKS,
      'Note.md': `Mine:\n\n\`\`\`base\n${BOOKS}\`\`\`\n\nThe end.\n`,
      'Shown.md': '![[Books.base#Words]]\n',
      'Torn.md': '```base\nviews: [\n```\n',
      'Plain.md': '```js\nlet a;\n```\n',
    });
  });

  it('have the view they open with as a table in a note', async () => {
    const shown = html(await drawn('Note'));
    expect(shown).toContain('<p>Mine:</p>');
    expect(shown).toContain('<p>The end.</p>');
    expect(shown).not.toContain('<pre');
    const rows = [...shown.matchAll(/<tr>(.*?)<\/tr>/gs)].map(([, cells = '']) =>
      [...cells.matchAll(/<t[hd]>(.*?)<\/t[hd]>/g)].map(([, cell]) => cell),
    );
    expect(rows).toEqual([
      ['Name', 'Written by', 'Pages', 'Half', 'Wrong', 'Read', 'Started', 'Site', 'Tags'],
      [
        '<a href="Dune.html">Dune</a>',
        '<a href="Frank Herbert.html">Frank Herbert</a>',
        '612',
        '306',
        '',
        '☑',
        formatDay('2026-01-05'),
        '<a href="https://example.com/dune" rel="noopener noreferrer">example.com/dune</a>',
        '#book, #scifi',
      ],
      ['<a href="Emma.html">Emma</a>', 'Jane Austen', '474', '237', '', '☐', '', '', '#book'],
      ['', '', '<strong>Sum </strong>1086', '', '', '', '', '', ''],
    ]);
  });

  it('have all their views on a page of their own, by name and in their groups', async () => {
    const shown = html(await drawn('Books'));
    expect([...shown.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map(([, name]) => name)).toEqual([
      'All',
      'By status',
      'Words',
      'Broken',
    ]);
    expect(shown).toMatch(/<strong>done<\/strong><\/p>\s*<div><table>.*Dune/s);
    expect(shown).toMatch(/<strong>No Status<\/strong><\/p>\s*<div><table>.*Emma/s);
    expect(shown).toContain(
      '<ol start="1"><li><a href="Dune.html">Dune</a> by <a href="Frank Herbert.html">',
    );
    // what is wrong with a view is said where it would be
    expect(shown).toMatch(/Broken<\/h2>\s*<p><em>.+<\/em><\/p>/);
  });

  it('show the view a page asks for, under the link to them', async () => {
    const shown = html(await drawn('Shown'));
    expect(shown).toMatch(/^<p><a href="Books.html">Books<\/a><\/p>\s*<ol start="1"><li>/);
    expect(shown).not.toContain('<table');
  });

  it('stay the text they are when that can not be read, and other code is left alone', async () => {
    expect(html(await drawn('Torn'))).toContain('views: [');
    const { docs } = getState();
    const shows = (title: string) => showsBase(getState(), docs[titled(title).id]!);
    expect(['Note', 'Books', 'Shown', 'Torn', 'Plain', 'Dune'].map(shows)).toEqual([
      true,
      true,
      true,
      true,
      false,
      false,
    ]);
  });

  it('go into a website and a word document', async () => {
    const state = getState();
    const id = titled('Books').id;
    const docs = await drawnDocs(state, [id]);
    const site = buildSite(state, { rootId: null, title: 'Mine', drawn: docs });
    const page = site.files.find((file) => file.path === 'books.html')!.content;
    expect(page).toContain('href="dune.html">Dune</a>');
    expect(page).not.toContain('hasTag');
    // what a base finds does not count as linked from it
    expect(site.files.find((file) => file.path === 'dune.html')!.content).not.toContain(
      'books.html">Books</a></li></ul></section>',
    );
    const word = docToDocx(docs.get(id)!, {
      title: 'Books',
      picture: () => null,
      titleOf: (other) => displayTitle(state.pages[other]!),
    });
    expect(word['word/document.xml']).toContain('<w:tbl>');
    expect(word['word/document.xml']).toContain('Frank Herbert');
  });
});
