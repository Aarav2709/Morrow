import { describe, expect, it } from 'vitest';
import { anchorSlice, replaceAnchorSlice } from '../anchors';
import type { DocNode } from '../model';
import { markdownToDoc, markdownToPage } from './parse';
import { docToMarkdown } from './serialize';

const text = (value: string, marks?: string[]): DocNode =>
  marks
    ? { type: 'text', text: value, marks: marks.map((type) => ({ type })) }
    : { type: 'text', text: value };
const p = (...content: DocNode[]): DocNode => ({ type: 'paragraph', content });

// a realistic note touching every supported block
const NOTE = `## Weekly review

Shipped the **sidebar** rewrite, fixed *two* bugs and wrote \`docs\`. See [the plan](https://example.org/plan).

Also <u>underlined</u> and ~~struck~~ text.

- Groceries
  - oat milk
  - bread
- Post office

1. Draft
2. Edit
3. Publish

- [x] Book train tickets
- [ ] Call the landlord

> Simplicity is prerequisite for reliability.

\`\`\`ts
const answer = 42;
\`\`\`

---

| Book | Author |
| --- | --- |
| Middlemarch | George Eliot |
| Piranesi | Susanna Clarke |
`;

describe('copying as plain text', () => {
  const plain = (text: string) => docToMarkdown(markdownToDoc(text), { plain: true });

  it('breaks lines where they break, without html or a mark at their end', () => {
    expect(plain('One\\\ntwo\n\n<br>\n\n<br>\n\nThree ^abc12\n')).toBe('One\ntwo\n\n\n\nThree\n');
    expect(plain('- item\\\n  more\n- <br>\n\n  under\n')).toBe('- item\n  more\n- \n\n  under\n');
    expect(plain('> quote\\\n> on\n')).toBe('> quote\n> on\n');
  });

  it('keeps a table row on its line', () => {
    const table =
      '<!-- column-widths: 90 0 -->\n| A | B |\n| --- | --- |\n| x<br>y | <ul><li>1</li><li>2</li></ul> |\n';
    expect(plain(table)).toBe('| A | B |\n| --- | --- |\n| x y | 1, 2 |\n');
  });

  it('writes blocks other apps have no markdown for as their words', () => {
    expect(
      plain('<details open>\n<summary><h2>More</h2></summary>\n\nInside & <u>under</u>\n\n</details>\n'),
    ).toBe('## More\n\nInside & under\n');
    const columns =
      '<div data-columns>\n<div data-column>\n\nLeft\n\n</div>\n<div data-column>\n\nRight\n\n</div>\n</div>\n';
    expect(plain(columns)).toBe('Left\n\nRight\n');
    expect(plain('<!-- background: red -->\nShaded\n\n<!-- toc -->\n\n<!-- letters -->\n1. a\n')).toBe(
      'Shaded\n\n1. a\n',
    );
    expect(plain('<iframe src="https://a.example/x" height="300"></iframe>\n')).toBe('https://a.example/x\n');
  });
});

describe('markdown import', () => {
  const doc = markdownToDoc(NOTE);
  const types = doc.content!.map((node) => node.type);

  it('maps every supported block', () => {
    expect(types).toEqual([
      'heading',
      'paragraph',
      'paragraph',
      'bulletList',
      'orderedList',
      'taskList',
      'blockquote',
      'codeBlock',
      'horizontalRule',
      'table',
    ]);
  });

  it('keeps a single newline as a line break and writes it back as one newline', () => {
    const doc = markdownToDoc('Line one\nLine two\n\nNext paragraph\n');
    expect(doc.content![0]!.content!.map((node) => node.type)).toEqual(['text', 'softBreak', 'text']);
    expect(docToMarkdown(doc)).toBe('Line one\nLine two\n\nNext paragraph\n');
    expect(docToMarkdown(doc, { plain: true })).toBe('Line one\nLine two\n\nNext paragraph\n');
  });

  it('keeps a newline in a list item instead of joining its lines', () => {
    expect(docToMarkdown(markdownToDoc('- one\n  two\n'))).toBe('- one\n  two\n');
  });

  it('keeps inline formatting', () => {
    const marks = doc.content![1]!.content!.flatMap((node) => (node.marks ?? []).map((mark) => mark.type));
    expect(marks).toEqual(expect.arrayContaining(['bold', 'italic', 'code', 'link']));
    const second = doc.content![2]!.content!.flatMap((node) => (node.marks ?? []).map((mark) => mark.type));
    expect(second).toEqual(['underline', 'strike']);
  });

  it('reads checklists, nesting and code languages', () => {
    const tasks = doc.content![5]!.content!;
    expect(tasks.map((item) => item.attrs?.checked)).toEqual([true, false]);
    expect(tasks[0]!.content![0]!.content![0]!.text).toBe('Book train tickets');
    expect(doc.content![3]!.content![0]!.content![1]!.type).toBe('bulletList');
    expect(doc.content![7]!.attrs?.language).toBe('ts');
  });

  it('keeps a toggle heading through a save and load', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [
        {
          type: 'details',
          attrs: { open: false },
          content: [
            { type: 'detailsSummary', attrs: { level: 2 }, content: [text('Section')] },
            { type: 'detailsContent', content: [p(text('Inside'))] },
          ],
        },
      ],
    };
    const markdown = docToMarkdown(doc);
    expect(markdown).toContain('<summary><h2>Section</h2></summary>');
    const summary = markdownToDoc(markdown).content![0]!.content![0]!;
    expect(summary).toEqual({ type: 'detailsSummary', attrs: { level: 2 }, content: [text('Section')] });
  });

  it('keeps the width of a resized picture the way obsidian writes it', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [{ type: 'image', attrs: { fileId: null, src: 'cat.png', alt: 'A cat', width: 320 } }],
    };
    const markdown = docToMarkdown(doc);
    expect(markdown).toBe('![A cat|320](cat.png)\n');
    expect(markdownToDoc(markdown).content![0]!.attrs).toEqual({
      fileId: null,
      src: 'cat.png',
      alt: 'A cat',
      width: 320,
    });
    expect(markdownToDoc('![2024 trip](trip.png)\n').content![0]!.attrs?.alt).toBe('2024 trip');
  });

  it('keeps a toggle open or closed through a save and load', () => {
    const toggle = (open: boolean): DocNode => ({
      type: 'doc',
      content: [
        {
          type: 'details',
          attrs: { open },
          content: [
            { type: 'detailsSummary', content: [text('Section')] },
            { type: 'detailsContent', content: [p(text('Inside'))] },
          ],
        },
      ],
    });
    expect(markdownToDoc(docToMarkdown(toggle(true))).content![0]!.attrs).toEqual({ open: true });
    expect(markdownToDoc(docToMarkdown(toggle(false))).content![0]!.attrs).toEqual({ open: false });
  });

  it('keeps links and bold in a toggle title through a save and load', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [
        {
          type: 'details',
          attrs: { open: false },
          content: [
            {
              type: 'detailsSummary',
              content: [
                text('See '),
                {
                  type: 'text',
                  text: 'the docs',
                  marks: [{ type: 'link', attrs: { href: 'https://example.org/a?b=1&c=2' } }],
                },
                text(' '),
                text('now', ['bold']),
              ],
            },
            { type: 'detailsContent', content: [p(text('Inside'))] },
          ],
        },
      ],
    };
    const summary = markdownToDoc(docToMarkdown(doc)).content![0]!.content![0]!;
    expect(summary.content).toEqual([
      text('See '),
      {
        type: 'text',
        text: 'the docs',
        marks: [{ type: 'link', attrs: { href: 'https://example.org/a?b=1&c=2' } }],
      },
      text(' '),
      text('now', ['bold']),
    ]);
  });

  it('keeps a callout icon, or no icon, in its obsidian metadata', () => {
    const callout = (attrs: Record<string, unknown>): DocNode => ({
      type: 'doc',
      content: [{ type: 'callout', attrs: { tone: 'tip', kind: 'tip', ...attrs }, content: [p(text('Hi'))] }],
    });
    const fire = docToMarkdown(callout({ icon: '🔥' })).trimEnd();
    expect(fire).toBe('> [!tip|icon:🔥]\n> Hi');
    expect(markdownToDoc(fire).content![0]!.attrs).toMatchObject({ kind: 'tip', icon: '🔥' });
    // a flat icon with a style and a colour, and a border without a background
    const flat = docToMarkdown(callout({ icon: 'icon:lightbulb:fill:orange', border: true })).trimEnd();
    expect(flat.split('\n')[0]).toBe('> [!tip|border|icon:icon:lightbulb:fill:orange]');
    expect(markdownToDoc(flat).content![0]!.attrs).toMatchObject({
      icon: 'icon:lightbulb:fill:orange',
      border: true,
    });
    const none = markdownToDoc(docToMarkdown(callout({ icon: 'none' }))).content![0]!;
    expect(none.attrs?.icon).toBe('none');
    const wide = markdownToDoc('> [!note|wide]- Folded\n> Body').content![0]!;
    expect(wide.attrs).toMatchObject({ meta: 'wide', fold: '-', title: 'Folded' });
    expect(docToMarkdown({ type: 'doc', content: [wide] }).trimEnd()).toBe('> [!note|wide]- Folded\n> Body');
  });

  it('keeps a picture caption as its title through a save and load', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [
        {
          type: 'image',
          attrs: { fileId: null, src: 'https://example.org/a.png', alt: 'A', caption: 'Seen "here"' },
        },
      ],
    };
    const markdown = docToMarkdown(doc);
    expect(markdown).toBe('![A](https://example.org/a.png "Seen \\"here\\"")\n');
    expect(markdownToDoc(markdown).content![0]).toMatchObject({
      type: 'image',
      attrs: { alt: 'A', caption: 'Seen "here"' },
    });
  });

  it('keeps a large quote large through a save and load', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [{ type: 'blockquote', attrs: { size: 'large' }, content: [p(text('Said'))] }],
    };
    const markdown = docToMarkdown(doc);
    expect(markdown).toBe('<!-- quote: large -->\n> Said\n');
    expect(markdownToDoc(markdown).content![0]).toMatchObject({
      type: 'blockquote',
      attrs: { size: 'large' },
    });
  });

  it('keeps the size of a website in the page, and that it is shown without its bar', () => {
    const markdown = '<iframe src="https://a.example/x" width="320" height="200" data-clean></iframe>\n';
    const embed = markdownToDoc(markdown);
    expect(embed.content![0]!.attrs).toEqual({
      src: 'https://a.example/x',
      width: 320,
      height: 200,
      clean: true,
    });
    expect(docToMarkdown(embed)).toBe(markdown);
    // a share of the page is not a width in pixels
    const whole = markdownToDoc('<iframe src="https://a.example/x" width="100%"></iframe>\n');
    expect(whole.content![0]!.attrs).toEqual({ src: 'https://a.example/x', height: null });
  });

  it('keeps what a picture links to, a website or a page', () => {
    const site = '[![A map|300](https://a.example/m.png "The way")](https://b.example/x)\n';
    const picture = markdownToDoc(site).content![0]!;
    expect(picture).toMatchObject({
      type: 'image',
      attrs: { alt: 'A map', width: 300, caption: 'The way', link: 'https://b.example/x' },
    });
    expect(docToMarkdown({ type: 'doc', content: [picture] })).toBe(site);
    const page = '[![A](https://a.example/m.png)](<Trip plan.md>)\n';
    const options = { resolvePage: (name: string) => (name === 'Trip plan' ? 'p1' : null) };
    const linked = markdownToDoc(page, options);
    expect(linked.content![0]!.attrs!.link).toBe('#/page/p1');
    expect(docToMarkdown(linked, { linkTarget: () => 'Trip plan' })).toBe(page);
    // a page that is not there yet keeps its link
    expect(docToMarkdown(markdownToDoc(page))).toBe('[![A](https://a.example/m.png)](Trip%20plan.md)\n');
  });

  it('keeps the caption of a block of code', () => {
    const code: DocNode = {
      type: 'codeBlock',
      attrs: { language: 'js', caption: 'Runs -- once' },
      content: [text('go()')],
    };
    const markdown = docToMarkdown({ type: 'doc', content: [code] });
    expect(markdown.trimEnd()).toBe('<!-- caption: Runs - once -->\n```js\ngo()\n```');
    expect(markdownToDoc(markdown).content![0]!.attrs).toEqual({ language: 'js', caption: 'Runs - once' });
  });

  it('keeps a callout background through a save and load', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [
        { type: 'callout', attrs: { tone: 'note', backgroundColor: 'red' }, content: [p(text('Careful'))] },
      ],
    };
    const markdown = docToMarkdown(doc);
    expect(markdown).toContain('<!-- background: red -->');
    expect(markdownToDoc(markdown).content![0]!).toMatchObject({
      type: 'callout',
      attrs: { backgroundColor: 'red' },
    });
  });

  it('keeps a table header column through a save and load', () => {
    const cell = (type: string, value: string): DocNode => ({ type, content: [p(text(value))] });
    const doc: DocNode = {
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            { type: 'tableRow', content: [cell('tableHeader', 'Name'), cell('tableHeader', 'Age')] },
            { type: 'tableRow', content: [cell('tableHeader', 'Ada'), cell('tableCell', '36')] },
          ],
        },
      ],
    };
    const markdown = docToMarkdown(doc);
    expect(markdown.startsWith('<!-- header-column -->\n| Name |')).toBe(true);
    const row = markdownToDoc(markdown).content![0]!.content![1]!;
    expect(row.content!.map((c) => c.type)).toEqual(['tableHeader', 'tableCell']);
    expect(
      markdownToDoc('| a | b |\n| --- | --- |\n| c | d |').content![0]!.content![1]!.content![0]!.type,
    ).toBe('tableCell');
  });

  it('keeps lists and pictures inside table cells through a save and load', () => {
    const item = (type: string, value: string, ...rest: DocNode[]): DocNode => ({
      type,
      ...(type === 'taskItem' ? { attrs: { checked: value === 'done' } } : {}),
      content: [p(text(value)), ...rest],
    });
    const cells: DocNode[][] = [
      [p(text('Plan'))],
      [
        p(text('Before')),
        {
          type: 'bulletList',
          content: [item('listItem', 'one', { type: 'bulletList', content: [item('listItem', 'nested')] })],
        },
        p(text('After')),
      ],
      [
        {
          type: 'orderedList',
          attrs: { start: 3 },
          content: [item('listItem', 'three'), item('listItem', 'four')],
        },
      ],
      [{ type: 'taskList', content: [item('taskItem', 'done'), item('taskItem', 'todo')] }],
      [{ type: 'image', attrs: { fileId: null, src: 'attachments/cat.png', alt: 'cat' } }],
    ];
    const doc: DocNode = {
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: cells.map(() => ({ type: 'tableHeader', content: [p(text('h'))] })),
            },
            { type: 'tableRow', content: cells.map((content) => ({ type: 'tableCell', content })) },
          ],
        },
      ],
    };
    const markdown = docToMarkdown(doc);
    expect(markdown.trimEnd().split('\n')).toHaveLength(3);
    const row = markdownToDoc(markdown).content![0]!.content![1]!;
    expect(row.content!.map((cell) => cell.content)).toEqual(cells);
    // and it is still the same after a second save
    expect(docToMarkdown(markdownToDoc(markdown))).toBe(markdown);
  });

  it('builds tables with a header row', () => {
    const rows = doc.content![9]!.content!;
    expect(rows).toHaveLength(3);
    expect(rows[0]!.content![0]!.type).toBe('tableHeader');
    expect(rows[1]!.content![1]!.content![0]!.content![0]!.text).toBe('George Eliot');
  });

  it('uses the first level one heading as the title', () => {
    const page = markdownToPage('# Trip notes\n\nPack light.', 'file');
    expect(page.title).toBe('Trip notes');
    expect(page.doc.content).toHaveLength(1);
    expect(markdownToPage('Just text', 'fallback').title).toBe('fallback');
  });

  it('resolves wiki links and keeps links to pages that do not exist yet', () => {
    const doc = markdownToDoc('See [[Garden]] and [[Nowhere]].', {
      resolvePage: (title) => (title === 'Garden' ? 'g1' : null),
    });
    const nodes = doc.content![0]!.content!;
    expect(nodes.map((node) => node.type)).toEqual(['text', 'pageLink', 'text', 'pageLink', 'text']);
    expect(nodes[1]!.attrs).toEqual({ id: 'g1', label: 'Garden' });
    expect(nodes[3]!.attrs).toEqual({ id: null, label: 'Nowhere', target: 'Nowhere' });
    const plain = markdownToDoc('See [[Nowhere]].', { keepUnresolved: false });
    expect(plain.content![0]!.content).toEqual([text('See [[Nowhere]].')]);
  });

  it('splits mixed task and bullet lists', () => {
    const doc = markdownToDoc('- [ ] task\n- plain\n- [x] done\n- [ ]');
    expect(doc.content!.map((node) => node.type)).toEqual(['taskList', 'bulletList', 'taskList']);
    expect(doc.content![2]!.content).toHaveLength(2);
  });

  it('handles empty and hostile input', () => {
    expect(markdownToDoc('')).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
    expect(() => markdownToDoc('>'.repeat(5000))).not.toThrow();
    expect(() => markdownToDoc('['.repeat(10000))).not.toThrow();
  });
});

describe('markdown export', () => {
  it('round trips a realistic note without losing structure or text', () => {
    const first = markdownToDoc(NOTE);
    const exported = docToMarkdown(first);
    expect(markdownToDoc(exported)).toEqual(first);
  });

  it('writes the expected syntax', () => {
    const out = docToMarkdown(markdownToDoc(NOTE));
    expect(out).toContain('## Weekly review');
    expect(out).toContain('**sidebar**');
    expect(out).toContain('- [x] Book train tickets');
    expect(out).toContain('  - oat milk');
    expect(out).toContain('```ts\nconst answer = 42;\n```');
    expect(out).toContain('| Middlemarch | George Eliot |');
  });

  it('escapes characters that would otherwise become formatting', () => {
    const doc: DocNode = { type: 'doc', content: [p(text('# not a heading *nor* _this_ [x]'))] };
    const out = docToMarkdown(doc);
    expect(markdownToDoc(out)).toEqual(doc);
  });

  it('keeps whitespace outside of marks', () => {
    const doc: DocNode = { type: 'doc', content: [p(text('a'), text(' bold ', ['bold']), text('b'))] };
    expect(docToMarkdown(doc)).toBe('a **bold** b\n');
  });

  it('writes page links as wiki links with current titles', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [p(text('see '), { type: 'pageLink', attrs: { id: 'x', label: 'Old' } })],
    };
    expect(docToMarkdown(doc, { titleOf: () => 'New title' })).toBe('see [[New title]]\n');
  });

  it('fences code that contains backticks', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [{ type: 'codeBlock', attrs: { language: null }, content: [text('```\nx')] }],
    };
    expect(markdownToDoc(docToMarkdown(doc))).toEqual(doc);
  });
});

describe('obsidian flavoured markdown', () => {
  const roundTrip = (source: string) => docToMarkdown(markdownToDoc(source, { resolvePage: () => null }));

  it('reads aliases, headings and embeds in wiki links', () => {
    const doc = markdownToDoc('[[Projects/Garden#Beds|the beds]] ![[Diagram]]', {
      resolvePage: (target) => (target === 'Projects/Garden' ? 'g' : null),
    });
    const [link, , embed] = doc.content![0]!.content!;
    expect(link!.attrs).toEqual({ id: 'g', label: 'the beds', anchor: 'Beds', alias: 'the beds' });
    expect(embed!.attrs).toMatchObject({ id: null, target: 'Diagram', embed: true });
  });

  it('round trips wiki links, callouts, maths and highlights exactly', () => {
    const source = [
      'See [[Garden#Beds|the beds]] and ![[Sketch]].',
      '',
      '> [!warning]- Watch out',
      '> The ==soil== is wet.',
      '',
      'Energy is $E = mc^2$ but it costs $5 and $10.',
      '',
      '$$',
      '\\int_0^1 x\\,dx',
      '$$',
      '',
      '<div class="custom">kept as written</div>',
      '',
    ].join('\n');
    expect(roundTrip(source)).toBe(source);
  });

  it('reads callout types, titles and folding', () => {
    const doc = markdownToDoc('> [!TIP]+ Remember\n> Water daily.');
    expect(doc.content![0]).toEqual({
      type: 'callout',
      attrs: { tone: 'tip', kind: 'tip', title: 'Remember', fold: '+' },
      content: [p(text('Water daily.'))],
    });
  });

  it('keeps maths and highlights out of code', () => {
    const doc = markdownToDoc('`$x$` and `==y==`');
    expect(doc.content![0]!.content!.every((node) => node.type === 'text')).toBe(true);
  });

  it('does not escape ordinary punctuation', () => {
    const doc: DocNode = { type: 'doc', content: [p(text('snake_case [x] #tag 100% a+b'))] };
    expect(docToMarkdown(doc)).toBe('snake_case [x] #tag 100% a+b\n');
  });

  it('keeps remote images as images without loading them', () => {
    const doc = markdownToDoc('![logo](https://example.org/logo.png)');
    expect(doc.content![0]).toEqual({
      type: 'image',
      attrs: { fileId: null, src: 'https://example.org/logo.png', alt: 'logo' },
    });
    expect(docToMarkdown(doc)).toBe('![logo](https://example.org/logo.png)\n');
  });

  it('escapes text that would otherwise become a link, maths or a highlight', () => {
    const doc: DocNode = { type: 'doc', content: [p(text('[[not a link]] $a$ and $b$ ==no== [x](y)'))] };
    expect(markdownToDoc(docToMarkdown(doc))).toEqual(doc);
  });
});

describe('colours', () => {
  it('round trips text colours and coloured highlights as html other apps show', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [
        p(
          { type: 'text', text: 'red words', marks: [{ type: 'textColor', attrs: { color: 'red' } }] },
          text(' and '),
          { type: 'text', text: 'blue marker', marks: [{ type: 'highlight', attrs: { color: 'blue' } }] },
          text(' and '),
          { type: 'text', text: 'plain marker', marks: [{ type: 'highlight' }] },
        ),
      ],
    };
    const out = docToMarkdown(doc);
    expect(out).toBe(
      '<span style="color: #d44c47">red words</span> and <mark style="background: #e7f3f8">blue marker</mark> and ==plain marker==\n',
    );
    expect(markdownToDoc(out)).toEqual(doc);
  });

  it('round trips a block background as a comment above the block', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [
        { ...p(text('Shaded')), attrs: { backgroundColor: 'yellow' } },
        { type: 'heading', attrs: { level: 2, backgroundColor: 'blue' }, content: [text('Title')] },
        p(text('Plain')),
      ],
    };
    const out = docToMarkdown(doc);
    expect(out).toBe('<!-- background: yellow -->\nShaded\n\n<!-- background: blue -->\n## Title\n\nPlain\n');
    expect(markdownToDoc(out)).toEqual(doc);
  });

  it('round trips a background on one item of a list at the end of its line', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', attrs: { backgroundColor: 'red' }, content: [p(text('One'))] },
            { type: 'listItem', content: [p(text('Two'))] },
          ],
        },
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: false, backgroundColor: 'blue' },
              content: [p(text('Do'))],
            },
          ],
        },
      ],
    };
    const out = docToMarkdown(doc);
    expect(out).toBe('- One <!-- background: red -->\n- Two\n\n- [ ] Do <!-- background: blue -->\n');
    expect(markdownToDoc(out)).toEqual(doc);
  });

  it('round trips a picture set to one side as a comment above it', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [
        {
          type: 'image',
          attrs: { fileId: null, src: 'https://example.org/a.png', alt: 'a', width: 300, align: 'right' },
        },
      ],
    };
    const out = docToMarkdown(doc);
    expect(out).toBe('<!-- align: right -->\n![a|300](https://example.org/a.png)\n');
    expect(markdownToDoc(out).content![0]!.attrs?.align).toBe('right');
  });

  it('round trips lines and headings set in the middle, right or across as a comment above them', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2, align: 'center' }, content: [text('Title')] },
        { type: 'paragraph', attrs: { align: 'right' }, content: [text('Signed')] },
        { type: 'paragraph', attrs: { align: 'justify' }, content: [text('Long words')] },
        { type: 'paragraph', attrs: { align: 'left' }, content: [text('Plain')] },
      ],
    };
    const out = docToMarkdown(doc);
    expect(out).toBe(
      '<!-- align: center -->\n## Title\n\n<!-- align: right -->\nSigned\n\n<!-- align: justify -->\nLong words\n\nPlain\n',
    );
    const back = markdownToDoc(out).content!;
    expect(back.map((node) => node.attrs?.align ?? null)).toEqual(['center', 'right', 'justify', null]);
  });

  it('round trips websites shown in a page, bookmarks and link mentions', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [
        { type: 'webEmbed', attrs: { src: 'https://example.org/widget?a=1&b=2', height: 500 } },
        {
          type: 'bookmark',
          attrs: { href: 'https://example.org/post', title: 'A post', description: 'What it is -- in short' },
        },
        {
          type: 'paragraph',
          content: [
            text('See '),
            { type: 'linkMention', attrs: { href: 'https://example.org/doc', title: 'The doc' } },
            text(' now'),
          ],
        },
      ],
    };
    const out = docToMarkdown(doc);
    expect(out).toBe(
      '<iframe src="https://example.org/widget?a=1&b=2" height="500"></iframe>\n\n' +
        '<!-- bookmark: What it is - in short -->\n[A post](https://example.org/post)\n\n' +
        'See [The doc](https://example.org/doc "mention") now\n',
    );
    const back = markdownToDoc(out).content!;
    expect(back[0]).toEqual({
      type: 'webEmbed',
      attrs: { src: 'https://example.org/widget?a=1&b=2', height: 500 },
    });
    expect(back[1]).toEqual({
      type: 'bookmark',
      attrs: { href: 'https://example.org/post', title: 'A post', description: 'What it is - in short' },
    });
    expect(back[2]!.content![1]).toEqual({
      type: 'linkMention',
      attrs: { href: 'https://example.org/doc', title: 'The doc' },
    });
  });

  it('round trips a date that runs to another and repeats, as obsidian tasks writes it', () => {
    const out = '- [ ] Trip [[2026-11-20]] 09:00 → [[2026-11-22]] 18:00 🔁 every week for 3 times now\n';
    const doc = markdownToDoc(out);
    const line = doc.content![0]!.content![0]!.content![0]!;
    expect(line.content![1]).toEqual({
      type: 'dateMention',
      attrs: {
        date: '2026-11-20',
        time: '09:00',
        end: '2026-11-22',
        endTime: '18:00',
        repeat: 'every week for 3 times',
      },
    });
    expect(docToMarkdown(doc)).toBe(out);
  });

  it('keeps a page shown without its title as a comment above the line', () => {
    const out = '<!-- embed: no title -->\n![[Notes]]\n';
    const doc = markdownToDoc(out);
    expect(doc.content![0]!.attrs?.embedTitle).toBe(false);
    expect(docToMarkdown(doc)).toBe(out);
  });

  it('keeps an html block drawn as a preview as a comment above it', () => {
    const out = '<!-- preview -->\n```html\n<p>Hi</p>\n```\n';
    const doc = markdownToDoc(out);
    expect(doc.content![0]!.type).toBe('codeBlock');
    expect(doc.content![0]!.attrs?.preview).toBe(true);
    expect(docToMarkdown(doc)).toBe(out);
  });

  it('keeps a list counted in letters, numbered in the file', () => {
    const item = (words: string) => ({ type: 'listItem', content: [p(text(words))] });
    const doc: DocNode = {
      type: 'doc',
      content: [{ type: 'orderedList', attrs: { start: 1, type: 'a' }, content: [item('One'), item('Two')] }],
    };
    const out = docToMarkdown(doc);
    expect(out).toBe('<!-- letters -->\n1. One\n2. Two\n');
    expect(markdownToDoc(out)).toEqual(doc);
  });

  it('leaves a comment with a colour it does not know alone', () => {
    const doc = markdownToDoc('<!-- background: mauve -->\nWords');
    expect(doc.content!.some((node) => node.attrs?.backgroundColor)).toBe(false);
  });

  it('snaps other colours to the nearest one in the palette', () => {
    const doc = markdownToDoc('<span style="color: #ff0000">alarm</span>');
    expect(doc.content![0]!.content![0]!.marks).toEqual([{ type: 'textColor', attrs: { color: 'red' } }]);
  });
});

describe('layout blocks', () => {
  it('keeps columns, a table of contents and dates through a save and load', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'tableOfContents' },
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Plan' }] },
        {
          type: 'columns',
          content: [
            { type: 'column', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Left' }] }] },
            {
              type: 'column',
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'Right' }] },
                {
                  type: 'bulletList',
                  content: [
                    {
                      type: 'listItem',
                      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'item' }] }],
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Due ' },
            { type: 'dateMention', attrs: { date: '2026-10-20' } },
          ],
        },
      ],
    };
    const markdown = docToMarkdown(doc);
    expect(markdown).toContain('<!-- toc -->');
    expect(markdown).toContain('[[2026-10-20]]');
    expect(markdownToDoc(markdown)).toEqual(doc);
  });
});

describe('block ids and anchors', () => {
  it('keeps an obsidian block id on its paragraph and writes it back the same', () => {
    const source = 'A thought worth linking to ^idea-1\n\n- [ ] A task ^task9\n\n^loose\n';
    const doc = markdownToDoc(source);
    expect(doc.content![0]).toEqual({
      type: 'paragraph',
      attrs: { blockId: 'idea-1' },
      content: [{ type: 'text', text: 'A thought worth linking to' }],
    });
    expect(docToMarkdown(doc)).toBe(source);
  });

  it('keeps the id of a picture or a file on it', () => {
    const files = {
      resolveFile: (href: string) => ({ fileId: href, name: href, image: href.endsWith('.png') }),
    };
    const again = (source: string) => docToMarkdown(markdownToDoc(source, files), { filePath: (id) => id });
    const source =
      '![A cat|300](cat.png "Asleep") ^cat1\n\n[song.mp3](song.mp3) ^song\n\n- ![](dog.png) ^dog\n';
    const doc = markdownToDoc(source, files);
    expect(doc.content!.slice(0, 2).map((node) => [node.type, node.attrs?.blockId])).toEqual([
      ['image', 'cat1'],
      ['fileAttachment', 'song'],
    ]);
    expect(again(source)).toBe(
      '![A cat|300](cat.png "Asleep") ^cat1\n\n[song.mp3](song.mp3) ^song\n\n- ![](dog.png) ^dog\n',
    );
    expect(anchorSlice(doc, '^cat1')?.content?.[0]?.type).toBe('image');
    // obsidian's own way to show a picture, and one on the web
    expect(again('![[cat.png]] ^cat1\n')).toBe('![](cat.png) ^cat1\n');
    expect(again('![](https://example.com/a.png) ^web\n')).toBe('![](https://example.com/a.png) ^web\n');
    // a line with a picture among its words becomes several blocks, only the first has the id
    const split = again('Before ![](cat.png) after ^mix\n');
    expect(split).toContain('Before ^mix\n\n![](cat.png)\n');
    expect(split.match(/\^mix/g)).toHaveLength(1);
    // without files the id has nothing to say, plain text leaves it out
    expect(docToMarkdown(doc, { plain: true, filePath: (id) => id })).not.toContain('^');
  });

  it('keeps the id of a picture changed where it is shown in another page', () => {
    const doc = markdownToDoc('Intro\n\n![Cat](https://example.com/cat.png) ^cat1\n\nEnd\n');
    const shown = anchorSlice(doc, '^cat1')!.content!;
    const wider = shown.map((node) => ({ ...node, attrs: { ...node.attrs, width: 200 } }));
    expect(docToMarkdown(replaceAnchorSlice(doc, '^cat1', wider)!)).toBe(
      'Intro\n\n![Cat|200](https://example.com/cat.png) ^cat1\n\nEnd\n',
    );
    const other = [{ type: 'image', attrs: { src: 'https://example.com/dog.png', alt: '' } }];
    expect(docToMarkdown(replaceAnchorSlice(doc, '^cat1', other)!)).toContain('dog.png) ^cat1');
  });

  it('cuts out the block or the heading section an anchor points at', () => {
    const doc = markdownToDoc(
      '# Plan\n\nIntro\n\n## Goals\n\nShip it ^ship\n\n### Detail\n\nMore\n\n## Later\n\nAfter\n',
    );
    expect(anchorSlice(doc, '^ship')?.content?.[0]?.attrs?.blockId).toBe('ship');
    const goals = anchorSlice(doc, 'goals');
    expect(goals?.content?.map((node) => node.type)).toEqual([
      'heading',
      'paragraph',
      'heading',
      'paragraph',
    ]);
    expect(anchorSlice(doc, '^missing')).toBeNull();
  });
});

describe('things that used to change on a reload', () => {
  it('keeps two lists right after one another apart', () => {
    const list = (type: string, ...items: string[]): DocNode => ({
      type,
      ...(type === 'orderedList' ? { attrs: { start: 1 } } : {}),
      content: items.map((item) => ({
        type: type === 'taskList' ? 'taskItem' : 'listItem',
        ...(type === 'taskList' ? { attrs: { checked: false } } : {}),
        content: [p(text(item))],
      })),
    });
    for (const type of ['orderedList', 'bulletList', 'taskList']) {
      const doc: DocNode = { type: 'doc', content: [list(type, 'a', 'b'), list(type, 'c'), list(type, 'd')] };
      expect(markdownToDoc(docToMarkdown(doc))).toEqual(doc);
    }
    const outer = list('bulletList', 'outer');
    outer.content![0]!.content!.push(list('orderedList', 'a'), list('orderedList', 'b'));
    const nested: DocNode = { type: 'doc', content: [outer] };
    expect(markdownToDoc(docToMarkdown(nested))).toEqual(nested);
    // only the second needs the other marker
    expect(
      docToMarkdown({ type: 'doc', content: [list('orderedList', 'a'), list('orderedList', 'b')] }),
    ).toBe('1. a\n\n1) b\n');
  });

  it('keeps the time written with a date', () => {
    const doc = markdownToDoc('Feed the cats [[2026-11-10]] 17:05 sharp');
    expect(doc.content![0]!.content).toEqual([
      { type: 'text', text: 'Feed the cats ' },
      { type: 'dateMention', attrs: { date: '2026-11-10', time: '17:05' } },
      { type: 'text', text: ' sharp' },
    ]);
    expect(docToMarkdown(doc)).toBe('Feed the cats [[2026-11-10]] 17:05 sharp\n');
  });

  it('keeps a date a date when that day has a note', () => {
    const doc = markdownToDoc('Feed the cats [[2026-11-10]]', { resolvePage: () => 'daily-note' });
    expect(doc.content![0]!.content![1]).toEqual({ type: 'dateMention', attrs: { date: '2026-11-10' } });
  });

  const files = {
    resolveFile: (href: string) => ({ fileId: href, name: href, image: href.endsWith('.png') }),
  };
  const settles = (markdown: string) => {
    let current = markdown;
    for (let i = 0; i < 3; i++)
      current = docToMarkdown(markdownToDoc(current, files), { filePath: (id) => id });
    return current;
  };

  it('keeps empty lines left between paragraphs', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'One' }] },
        { type: 'paragraph' },
        { type: 'paragraph' },
        { type: 'paragraph', content: [{ type: 'text', text: 'Two' }] },
        { type: 'paragraph' },
      ],
    };
    const markdown = docToMarkdown(doc);
    expect(markdown).toBe('One\n\n<br>\n\n<br>\n\nTwo\n');
    expect(markdownToDoc(markdown).content?.map((node) => (node.content ?? []).length)).toEqual([1, 0, 0, 1]);
  });

  it('keeps a picture in a nested bullet as a bullet, not a heading', () => {
    expect(settles('- parent\n  - ![](attachments/pic.png)\n')).toBe(
      '- parent\n  - ![](attachments/pic.png)\n',
    );
    expect(settles('- parent\n  - <br>\n  - b\n')).toBe('- parent\n  - <br>\n  - b\n');
  });
});

describe('table column widths', () => {
  it('keeps the widths columns were dragged to in a comment above the table', () => {
    const cell = (type: string, words: string, width?: number) => ({
      type,
      ...(width ? { attrs: { colwidth: [width] } } : {}),
      content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }],
    });
    const doc: DocNode = {
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            { type: 'tableRow', content: [cell('tableHeader', 'Name', 240), cell('tableHeader', 'Note')] },
            { type: 'tableRow', content: [cell('tableCell', 'Ada', 240), cell('tableCell', 'Hi')] },
          ],
        },
      ],
    };
    const out = docToMarkdown(doc);
    expect(out.startsWith('<!-- column-widths: 240 0 -->\n| Name | Note |')).toBe(true);
    expect(markdownToDoc(out)).toEqual(doc);
  });

  it('keeps merged cells as a plain grid with a comment, and merges them again on load', () => {
    const cell = (type: string, words: string, attrs?: Record<string, unknown>): DocNode => ({
      type,
      ...(attrs ? { attrs } : {}),
      content: [{ type: 'paragraph', content: words ? [{ type: 'text', text: words }] : [] }],
    });
    const doc: DocNode = {
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                cell('tableHeader', 'Plan', { colspan: 2, rowspan: 1, colwidth: [120, 80] }),
                cell('tableHeader', 'Cost'),
              ],
            },
            {
              type: 'tableRow',
              content: [
                cell('tableCell', 'Q1', { colspan: 1, rowspan: 2 }),
                cell('tableCell', 'Rent'),
                cell('tableCell', '10'),
              ],
            },
            { type: 'tableRow', content: [cell('tableCell', 'Food'), cell('tableCell', '5')] },
          ],
        },
      ],
    };
    const out = docToMarkdown(doc);
    expect(out).toBe(
      [
        '<!-- column-widths: 120 80 0 -->',
        '<!-- merged-cells: 0 0 1 2, 1 0 2 1 -->',
        '| Plan |  | Cost |',
        '| --- | --- | --- |',
        '| Q1 | Rent | 10 |',
        '|  | Food | 5 |',
        '',
      ].join('\n'),
    );
    const back = markdownToDoc(out).content![0]!;
    expect(back.content!.map((row) => row.content!.length)).toEqual([2, 3, 2]);
    expect(back.content![0]!.content![0]!.attrs).toEqual({ colspan: 2, rowspan: 1, colwidth: [120, 80] });
    expect(back.content![1]!.content![0]!.attrs).toMatchObject({ colspan: 1, rowspan: 2 });
    expect(docToMarkdown(markdownToDoc(out))).toBe(out);
  });

  it('leaves a merge that runs off the table as plain cells', () => {
    const out = markdownToDoc('<!-- merged-cells: 0 1 1 5 -->\n| a | b |\n| --- | --- |\n| c | d |');
    expect(out.content![0]!.content![0]!.content).toHaveLength(2);
    expect(JSON.stringify(out)).not.toContain('colspan');
  });
});

describe('single line breaks', () => {
  it('keeps emphasis that runs across one open in the file', () => {
    const source = '**bold across\nlines** and a [link](https://example.com)\nnext';
    expect(docToMarkdown(markdownToDoc(source))).toBe(`${source}\n`);
  });

  it('closes emphasis before a line break that it does not cross', () => {
    const source = '**bold**\nplain and [link](https://example.com)\nnext';
    expect(docToMarkdown(markdownToDoc(source))).toBe(`${source}\n`);
  });
});

describe('tabs', () => {
  it('keeps tabs, their titles and what is in them through a save and load', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [
        {
          type: 'tabs',
          content: [
            { type: 'tab', attrs: { title: 'Notes & "ideas"' }, content: [p(text('First'))] },
            {
              type: 'tab',
              attrs: { title: 'Links' },
              content: [
                p(text('Second')),
                {
                  type: 'columns',
                  content: [
                    { type: 'column', content: [p(text('A'))] },
                    { type: 'column', content: [p(text('B'))] },
                  ],
                },
              ],
            },
          ],
        },
        p(text('After')),
      ],
    };
    const markdown = docToMarkdown(doc);
    expect(markdown).toContain('<div data-tab="Notes &amp; &quot;ideas&quot;">');
    expect(markdownToDoc(markdown)).toEqual(doc);
  });
});

describe('column widths', () => {
  const column = (text: string, width?: number): DocNode => ({
    type: 'column',
    ...(width === undefined ? {} : { attrs: { width } }),
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  });

  it('keeps the widths columns were dragged to through a save and load', () => {
    const doc: DocNode = {
      type: 'doc',
      content: [{ type: 'columns', content: [column('Wide', 1.4), column('Narrow', 0.6), column('Even')] }],
    };
    const markdown = docToMarkdown(doc);
    expect(markdown).toContain('<div data-column data-width="1.4">\n\nWide');
    expect(markdown).toContain('<div data-column data-width="0.6">\n\nNarrow');
    expect(markdown).toContain('<div data-column>\n\nEven');
    expect(markdownToDoc(markdown)).toEqual(doc);
  });

  it('writes columns that were never resized the same as before', () => {
    const source =
      '<div data-columns>\n<div data-column>\n\nLeft\n\n</div>\n<div data-column>\n\nRight\n\n</div>\n</div>\n';
    const doc = markdownToDoc(source);
    expect(doc.content![0]!.content!.map((node) => node.attrs)).toEqual([undefined, undefined]);
    expect(docToMarkdown(doc)).toBe(source);
  });

  it('keeps the columns of a width that makes no sense, each with an even share', () => {
    const doc = markdownToDoc(
      '<div data-columns>\n<div data-column data-width="wide">\n\nA\n\n</div>\n<div data-column data-width="-2">\n\nB\n\n</div>\n<div data-column data-width="1">\n\nC\n\n</div>\n</div>',
    );
    expect(doc.content).toHaveLength(1);
    expect(doc.content![0]!.type).toBe('columns');
    expect(doc.content![0]!.content!.map((node) => node.attrs)).toEqual([undefined, undefined, undefined]);
  });
});
