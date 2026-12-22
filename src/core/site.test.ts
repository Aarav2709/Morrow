import { describe, expect, it } from 'vitest';
import { docToHtml, standalonePage } from './site';
import type { DocNode } from './model';

const context = {
  href: () => null,
  assetPath: (id: string) => `files/${id}`,
  titleOf: () => null,
  renderMath: undefined,
};
const text = (value: string, marks?: DocNode['marks']): DocNode => ({ type: 'text', text: value, marks });
const p = (...content: DocNode[]): DocNode => ({ type: 'paragraph', content });
const heading = (level: number, value: string): DocNode => ({
  type: 'heading',
  attrs: { level },
  content: [text(value)],
});
const html = (...content: DocNode[]) => docToHtml({ type: 'doc', content }, context);
const file = (...content: DocNode[]) => docToHtml({ type: 'doc', content }, { ...context, toFile: true });

describe('exporting a page as html', () => {
  it('keeps the colour of words and highlights, by notion names', () => {
    const out = html(
      p(
        text('red', [{ type: 'textColor', attrs: { color: 'red' } }]),
        text('green', [{ type: 'highlight', attrs: { color: 'green' } }]),
      ),
    );
    expect(out).toContain('<mark class="highlight-red" data-notion-highlight="red">red</mark>');
    expect(out).toContain('<mark class="highlight-teal_background" data-notion-highlight="teal_background">');
  });

  it('keeps headings at their own level with ids, and links the table of contents to them', () => {
    const out = html({ type: 'tableOfContents' }, heading(1, 'Plan'), {
      type: 'details',
      content: [
        { type: 'detailsSummary', content: [text('Folded')] },
        { type: 'detailsContent', content: [heading(2, 'Inside')] },
      ],
    });
    expect(out).toContain('<h1 dir="auto" id="plan">Plan</h1>');
    expect(out).toContain('<a class="table_of_contents-link" href="#inside">Inside</a>');
    expect(out).toContain('table_of_contents-indent-1');
  });

  it('writes tasks, callouts and code the way notion does', () => {
    const out = html(
      {
        type: 'taskList',
        content: [{ type: 'taskItem', attrs: { checked: true }, content: [p(text('Done'))] }],
      },
      { type: 'callout', attrs: { tone: 'note', backgroundColor: 'red' }, content: [p(text('Hey'))] },
      { type: 'codeBlock', attrs: { language: 'ts' }, content: [text('let a = 1')] },
    );
    expect(out).toContain('<ul class="to-do-list">');
    expect(out).toContain('class="checkbox checkbox-on"');
    expect(out).toContain('<span class="to-do-children-checked">Done</span>');
    expect(out).toContain('block-color-red_background');
    expect(out).toContain(
      '<pre class="code code-wrap language-typescript" tabindex="0"><code class="language-typescript"',
    );
  });

  it('puts the caption of a block of code under it in a figure', () => {
    const out = file({ type: 'codeBlock', attrs: { caption: 'a < b' }, content: [text('x')] });
    expect(out).toMatch(
      /<figure><pre class="code code-wrap[^>]*>.*<\/pre><figcaption>a &lt; b<\/figcaption><\/figure>/,
    );
  });

  it('says on the code itself how it wraps in a file, and calls no language plaintext', () => {
    const code = (language: string | null) =>
      file({ type: 'codeBlock', attrs: { language }, content: [text('a < b')] });
    const plain =
      '<pre class="code code-wrap language-plaintext" tabindex="0"><code style="white-space:pre-wrap;word-break:break-all" class="language-plaintext">a &lt; b</code></pre>';
    expect(code(null)).toBe(plain);
    expect(code('text')).toBe(plain);
    expect(code('py')).toContain('class="language-python" data-notion-code-syntax="python">');
  });

  it('puts the one line of a list item right in it, and keeps the paragraphs of a longer one', () => {
    const item = (...content: DocNode[]): DocNode => ({ type: 'listItem', content });
    const list = (...content: DocNode[]): DocNode => ({ type: 'bulletList', content });
    expect(html(list(item(p(text('One')), list(item(p(text('Under'))))), item(p(text('Two')))))).toBe(
      '<ul class="bulleted-list"><li dir="auto">One<ul class="bulleted-list"><li dir="auto">Under</li></ul></li>\n<li dir="auto">Two</li></ul>',
    );
    expect(html(list(item(p(text('One')), p(text('More')))))).toContain(
      '<li dir="auto"><p dir="auto">One</p>\n<p dir="auto">More</p></li>',
    );
  });

  it('writes the icon of a callout as the character it is', () => {
    const callout = (attrs: Record<string, unknown>) =>
      html({ type: 'callout', attrs, content: [p(text('Hey'))] });
    expect(callout({ tone: 'note', icon: '🎨' })).toContain(
      'data-notion-callout-icon="🎨"><div class="callout-icon"><span class="icon" data-emoji="🎨">🎨</span></div>',
    );
    // the one its type comes with in the app, and none at all
    expect(callout({ tone: 'warning', kind: 'warning' })).toContain(
      '<span class="icon" data-emoji="⚠️">⚠️</span>',
    );
    expect(callout({ tone: 'note', icon: 'none' })).not.toContain('icon');
    // one the app draws
    const drawn = docToHtml(
      {
        type: 'doc',
        content: [{ type: 'callout', attrs: { tone: 'note', icon: 'icon:star' }, content: [p()] }],
      },
      { ...context, renderIcon: (icon) => `<svg>${icon}</svg>` },
    );
    expect(drawn).toContain(
      'data-notion-callout-icon="icon:star"><div class="callout-icon"><span class="icon"><svg>',
    );
  });

  it('opens every toggle in a file, which paper could not', () => {
    const toggle: DocNode = {
      type: 'details',
      attrs: { open: false },
      content: [
        { type: 'detailsSummary', content: [text('More')] },
        { type: 'detailsContent', content: [p(text('Inside'))] },
      ],
    };
    expect(html(toggle)).toContain('<details class="toggle"><summary');
    expect(file(toggle)).toContain('<details class="toggle" open><summary');
  });

  it('gives a table its head when its first row is one', () => {
    const cell = (type: string, value: string): DocNode => ({ type, content: [p(text(value))] });
    const table = (...rows: DocNode[][]): DocNode => ({
      type: 'table',
      content: rows.map((content) => ({ type: 'tableRow', content })),
    });
    const head = [cell('tableHeader', 'Day'), cell('tableHeader', 'Where')];
    const body = [cell('tableCell', '1'), cell('tableCell', 'Lisbon')];
    expect(html(table(head, body))).toBe(
      '<div class="table"><table class="simple-table"><thead class="simple-table-header"><tr><th class="simple-table-header-color simple-table-header">Day</th>\n<th class="simple-table-header-color simple-table-header">Where</th></tr></thead><tbody><tr><td>1</td>\n<td>Lisbon</td></tr></tbody></table></div>',
    );
    // a column of headers is no head
    expect(html(table([head[0]!, body[1]!]))).not.toContain('<thead');
  });

  it('marks a formula of its own once, and one in the text by what it says', () => {
    const math = docToHtml(
      {
        type: 'doc',
        content: [
          { type: 'blockMath', attrs: { latex: 'x' } },
          p({ type: 'inlineMath', attrs: { latex: 'a<b' } }),
        ],
      },
      {
        ...context,
        renderMath: (latex, display) =>
          `<span class="katex${display ? '-display' : ''}">${latex.length}</span>`,
      },
    );
    expect(math).toContain(
      '<figure class="equation"><div class="equation-container"><span class="katex-display">1</span></div></figure>',
    );
    expect(math).toContain(
      '<span data-notion-inline-equation="a&lt;b" class="notion-text-equation-token"><span class="katex">3</span></span>',
    );
  });

  it('keeps where the words of a line are set', () => {
    expect(html({ ...p(text('Mid')), attrs: { align: 'center' } })).toBe(
      '<p dir="auto" style="text-align:center">Mid</p>',
    );
  });

  it('writes its colours and fonts as they are, for engines that know no variables', () => {
    const page = standalonePage('Notes', '<p>Hi</p>');
    expect(page).not.toMatch(/var\(|--[a-z]/);
    expect(page).not.toMatch(/[{;]font:/);
    expect(page).toContain('body{margin:2em auto;max-width:900px;background:#fff;');
    expect(page).toContain('ul,ol{margin:.6em 0;padding-inline-start:1.7em}');
  });

  it('writes a picture caption under it', () => {
    const out = html({ type: 'image', attrs: { fileId: 'a.png', alt: 'A', caption: 'The view' } });
    expect(out).toContain('alt="A"></a><figcaption>The view</figcaption></figure>');
  });

  it('centres a page exported on its own rather than leaving room for a list of pages', () => {
    const page = standalonePage('Notes', '<p>Hi</p>', { font: 'sans' });
    expect(page).toContain('<body class="font-sans">');
    expect(page).toContain('body.has-nav{');
    expect(page).not.toContain('prefers-color-scheme:dark');
  });
});

describe('tabs in a site', () => {
  it('shows tabs that switch with no script, the first one picked', () => {
    const html = docToHtml(
      {
        type: 'doc',
        content: [
          {
            type: 'tabs',
            content: [
              {
                type: 'tab',
                attrs: { title: 'One' },
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }],
              },
              {
                type: 'tab',
                attrs: { title: 'Two' },
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'b' }] }],
              },
            ],
          },
        ],
      },
      context,
    );
    expect(html).toMatch(
      /<input type="radio" name="(tabs-\d+)" id="\1-0" checked><label for="\1-0">One<\/label>/,
    );
    expect(html).toContain('<div class="tab-panel"><p dir="auto">b</p></div>');
  });
});

describe('columns in a site', () => {
  it('gives a column dragged wider or narrower its share of the row', () => {
    const column = (value: string, width?: number): DocNode => ({
      type: 'column',
      attrs: width === undefined ? undefined : { width },
      content: [p(text(value))],
    });
    const out = html({
      type: 'columns',
      content: [column('Wide', 1.5), column('Narrow', 0.5), column('Even')],
    });
    expect(out).toContain('<div class="column" style="flex-grow:1.5"><p');
    expect(out).toContain('<div class="column" style="flex-grow:0.5"><p');
    expect(out).toContain('<div class="column"><p');
    expect(out).not.toContain('--columns');
  });
});
