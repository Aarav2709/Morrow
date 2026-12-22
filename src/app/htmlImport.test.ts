// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { htmlFileToMarkdown, htmlToMarkdown } from './htmlImport';
import { markdownToDoc } from '../core/markdown/parse';
import { strToU8 } from 'fflate';
import { planArchiveImport } from '../core/importer';
import { docToMarkdown } from '../core/markdown/serialize';
import { emptyWorkspace } from '../core/model';
import { docToHtml, standalonePage } from '../core/site';
import { renderMathHtml } from './mathExport';

describe('importing html', () => {
  it('turns a page into markdown, keeping its headings, lists, links, pictures and tables', () => {
    const { title, markdown } =
      htmlToMarkdown(`<!doctype html><html><head><title>Trip</title><style>p{}</style></head>
      <body><h1>Trip</h1><p>Pack <strong>light</strong> and read <a href="https://example.org">this</a>.</p>
      <ul><li>Passport<ul><li>Copy</li></ul></li><li><input type="checkbox" checked>Tickets</li></ul>
      <img src="Trip/map%20one.png" alt="Map"><img src="data:image/png;base64,AAAA">
      <table><tr><th>Day</th><th>Where</th></tr><tr><td>1</td><td>Lisbon</td></tr></table>
      <pre><code class="language-js">let a = 1;</code></pre><script>alert(1)</script></body></html>`);
    expect(title).toBe('Trip');
    expect(markdown).toContain('Pack **light** and read [this](https://example.org).');
    expect(markdown).toContain('- Passport\n  - Copy');
    expect(markdown).toContain('- [x] Tickets');
    expect(markdown).toContain('![Map](<Trip/map one.png>)');
    expect(markdown).not.toContain('data:image');
    expect(markdown).toContain('| Day | Where |');
    expect(markdown).toContain('```js\nlet a = 1;\n```');
    expect(markdown).not.toContain('alert');
    expect(markdown.startsWith('# Trip')).toBe(false);
  });

  it('reads back as the same blocks once in markdown', () => {
    const doc = markdownToDoc(
      htmlFileToMarkdown('<p>One</p><h2>Two</h2><blockquote><p>Three</p></blockquote>', 'Note'),
    );
    expect(doc.content!.map((node) => node.type)).toEqual(['heading', 'paragraph', 'heading', 'blockquote']);
  });

  it('brings in notion callouts, colours and its table of contents as morrow blocks', () => {
    const markdown = htmlFileToMarkdown(
      `<article><div class="page-body">
      <nav class="block-color-gray table_of_contents"><div class="table_of_contents-item table_of_contents-indent-0"><a class="table_of_contents-link" href="#a">Plan</a></div></nav>
      <h2 id="a">Plan</h2>
      <aside class="block-color-red_background callout" data-notion-callout="" data-notion-callout-background="red_background"><div style="font-size:1.5em"><span class="icon">🔥</span></div><div style="width:100%"><p>Hot <mark class="highlight-blue" data-notion-highlight="blue">blue</mark> and <mark class="highlight-yellow_background">marked</mark></p></div></aside>
      </div></article>`,
      'Note',
    );
    const doc = markdownToDoc(markdown);
    const types = doc.content!.map((node) => node.type);
    expect(types).toEqual(['heading', 'tableOfContents', 'heading', 'callout']);
    const callout = doc.content![3]!;
    expect(callout.attrs).toMatchObject({ tone: 'danger', icon: '🔥', backgroundColor: 'red' });
    const words = callout.content![0]!.content!;
    expect(words.find((node) => node.text === 'blue')!.marks).toEqual([
      { type: 'textColor', attrs: { color: 'blue' } },
    ]);
    expect(words.find((node) => node.text === 'marked')!.marks).toEqual([
      { type: 'highlight', attrs: { color: 'yellow' } },
    ]);
  });

  it('keeps a large quote large, and the colour notion gave a whole block', () => {
    const doc = markdownToDoc(
      htmlToMarkdown(`<article><div class="page-body">
      <blockquote class="quote-large">Said</blockquote>
      <blockquote class="block-color-red quote-large">All <strong>red</strong> but <mark class="highlight-blue">this</mark><br>and more</blockquote>
      <blockquote class="block-color-blue_background">Shaded</blockquote>
      <h2 class="block-color-green_background">Green</h2><p class="block-color-purple">Purple</p>
      <p class="">Plain</p></div></article>`).markdown,
    );
    const [large, red, shaded, heading, purple, plain] = doc.content!;
    expect(large).toMatchObject({ type: 'blockquote', attrs: { size: 'large' } });
    expect(red).toMatchObject({ type: 'blockquote', attrs: { size: 'large' } });
    const colours = red!
      .content![0]!.content!.filter((node) => node.text?.trim())
      .map((node) => [
        node.text!.trim(),
        node.marks?.find((mark) => mark.type === 'textColor')?.attrs?.color,
      ]);
    expect(colours).toEqual([
      ['All', 'red'],
      ['red', 'red'],
      ['but', 'red'],
      ['this', 'blue'],
      ['and more', 'red'],
    ]);
    expect(shaded).toMatchObject({ type: 'blockquote', attrs: { backgroundColor: 'blue' } });
    expect(shaded!.attrs?.size ?? null).toBeNull();
    expect(heading).toMatchObject({ type: 'heading', attrs: { backgroundColor: 'green' } });
    expect(purple!.content![0]!.marks).toEqual([{ type: 'textColor', attrs: { color: 'purple' } }]);
    expect(plain!.content![0]!.marks ?? []).toEqual([]);
  });

  it('reads back a page morrow exported', () => {
    const markdown = `## Plan

<!-- align: center -->
In the middle with $e = mc^2$ and **bold**

- One
  - Under
- [Example](https://example.com)

$$
\\frac{1}{2}
$$

\`\`\`
no language
\`\`\`

\`\`\`python
print(1)
\`\`\`

<!-- background: orange -->
> [!warning|icon:🚧]
> Mind the step

<!-- background: blue -->
> [!note|icon:🎨]
> Paint

| Day | Where |
| --- | --- |
| 1 | Lisbon |
`;
    const body = docToHtml(markdownToDoc(markdown), {
      href: () => null,
      assetPath: () => '',
      titleOf: () => null,
      renderMath: renderMathHtml,
      toFile: true,
    });
    const back = htmlToMarkdown(standalonePage('Trip', body));
    expect(back.title).toBe('Trip');
    expect(docToMarkdown(markdownToDoc(back.markdown))).toBe(docToMarkdown(markdownToDoc(markdown)));
  });

  it('keeps the caption under a block of code', () => {
    const { markdown } = htmlToMarkdown(
      '<figure><pre class="code code-wrap"><code class="language-js">go()</code></pre><figcaption>Runs once</figcaption></figure>',
    );
    expect(markdown.trim()).toBe('<!-- caption: Runs once -->\n```js\ngo()\n```');
  });

  it('keeps the caption under a picture', () => {
    const { markdown } = htmlToMarkdown(
      '<figure class="image"><a href="a.png"><img src="a.png" alt="A"></a><figcaption>The view</figcaption></figure>',
    );
    expect(markdown).toBe('![A](a.png "The view")\n');
  });

  it('brings a notion subpage in under its page, with a link to it where notion had one', () => {
    const id1 = '0123456789abcdef0123456789abcdef';
    const id2 = 'fedcba9876543210fedcba9876543210';
    const parent = `<title>Trip</title><article><header><h1 class="page-title">Trip</h1></header><div class="page-body"><p>Plans</p><figure class="link-to-page"><a href="Trip%20${id1}/Packing%20list%20${id2}.html"><span class="icon">🎒</span>Packing list</a></figure></div></article>`;
    const child = `<title>Packing list</title><article><div class="page-body"><p>Socks</p></div></article>`;
    const entries = [
      { path: `Export/Trip ${id1}.md`, data: strToU8(htmlFileToMarkdown(parent, `Trip ${id1}`)) },
      {
        path: `Export/Trip ${id1}/Packing list ${id2}.md`,
        data: strToU8(htmlFileToMarkdown(child, `Packing list ${id2}`)),
      },
    ];
    let n = 0;
    const plan = planArchiveImport(emptyWorkspace(), entries, null, () => `id${n++}`, 1);
    expect(plan.pages.map((page) => [page.title, page.parentId])).toEqual([
      ['Trip', null],
      ['Packing list', 'id0'],
    ]);
    expect(plan.docs.id0!.content![1]).toEqual({
      type: 'paragraph',
      content: [{ type: 'pageLink', attrs: { id: 'id1', label: 'Packing list' } }],
    });
  });
});
