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
    expect(out).toContain('<pre class="code code-wrap"><code class="language-typescript"');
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
