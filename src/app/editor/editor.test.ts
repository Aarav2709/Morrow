// @vitest-environment happy-dom
import { Editor } from '@tiptap/core';
import { CellSelection } from '@tiptap/pm/tables';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocNode } from '../../core/model';
import { selectBlocks } from './BlockSelect';
import { changeCase, setBlockBackground, setHeading, turnInto } from './EditorMenus';
import { createExtensions } from './extensions';
import { tagDecorations } from './Extras';
import type { DecorationSet } from '@tiptap/pm/view';
import type { SlashOptions } from './SlashCommand';

const json = (target: Editor) => target.getJSON() as DocNode;

let editor: Editor | null = null;

function make(content: unknown): Editor {
  editor = new Editor({
    element: document.createElement('div'),
    extensions: createExtensions({
      onBlockMenu: () => {},
      resolvePage: () => null,
      openTag: () => {},
      createChild: () => null,
      openDate: () => {},
      pages: () => [],
      findPages: () => [],
      createPage: () => null,
      renderEmbed: () => {},
    } as never),
    content: content as never,
  });
  return editor;
}

// types text at the cursor the way a keyboard does, so input rules run
function type(target: Editor, text: string): void {
  for (const char of text) {
    const { from, to } = target.state.selection;
    const handled = target.view.someProp('handleTextInput', (handler) =>
      handler(target.view, from, to, char, () => target.state.tr.insertText(char, from, to)),
    );
    if (!handled) target.view.dispatch(target.state.tr.insertText(char, from, to));
  }
}

afterEach(() => {
  editor?.destroy();
  editor = null;
});

const p = (text: string) => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] });

describe('the editor', () => {
  it('turns a line into a toggle titled with it when > is typed in front of it', () => {
    const target = make({ type: 'doc', content: [p('Shopping list')] });
    target.commands.setTextSelection(1);
    type(target, '> ');
    const toggle = json(target).content![0]!;
    expect(toggle.type).toBe('details');
    expect(toggle.content![0]!.type).toBe('detailsSummary');
    expect(toggle.content![0]!.content![0]!.text).toBe('Shopping list');
    const body = toggle.content![1]!.content!;
    expect(body).toHaveLength(1);
    expect(body[0]!.type).toBe('paragraph');
    expect(body[0]!.content ?? []).toEqual([]);
  });

  it('keeps a heading level when it becomes a toggle', () => {
    const target = make({
      type: 'doc',
      content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Plans' }] }],
    });
    target.commands.setTextSelection(1);
    type(target, '> ');
    const summary = json(target).content![0]!.content![0]!;
    expect(summary.attrs?.level).toBe(2);
    expect(summary.content![0]!.text).toBe('Plans');
  });

  it('makes a toggle title a heading with #', () => {
    const target = make({ type: 'doc', content: [p('Notes')] });
    target.commands.setTextSelection(1);
    type(target, '> ');
    type(target, '### ');
    const summary = json(target).content![0]!.content![0]!;
    expect(summary.attrs?.level).toBe(3);
    expect(summary.content![0]!.text).toBe('Notes');
  });

  it('keeps no empty line at the end of a page', () => {
    const target = make({ type: 'doc', content: [p('One'), { type: 'horizontalRule' }] });
    expect(json(target).content!.map((node) => node.type)).toEqual(['paragraph', 'horizontalRule']);
  });

  it('changes the case of words in a table cell', () => {
    const cell = (type: string, text: string) => ({ type, content: [p(text)] });
    const target = make({
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            { type: 'tableRow', content: [cell('tableHeader', 'Name'), cell('tableHeader', 'Note')] },
            { type: 'tableRow', content: [cell('tableCell', 'ada'), cell('tableCell', 'quiet')] },
          ],
        },
      ],
    });
    let start = 0;
    target.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === 'quiet') start = pos;
    });
    target.commands.setTextSelection({ from: start, to: start + 5 });
    changeCase(target, (text) => text.toUpperCase());
    expect(target.getText()).toContain('QUIET');
    // dragging across cells picks whole cells
    const cells: number[] = [];
    target.state.doc.descendants((node, pos) => {
      if (node.type.name === 'tableCell') cells.push(pos);
    });
    target.view.dispatch(
      target.state.tr.setSelection(CellSelection.create(target.state.doc, cells[0]!, cells[1]!)),
    );
    changeCase(target, (text) => text.toLowerCase());
    expect(target.getText()).toContain('quiet');
    expect(target.getText()).toContain('ada');
  });

  it('changes the case of every cell picked, not only the first', () => {
    const cell = (text: string) => ({ type: 'tableCell', content: [p(text)] });
    const target = make({
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            { type: 'tableRow', content: [cell('one'), cell('two')] },
            { type: 'tableRow', content: [cell('three'), cell('four')] },
          ],
        },
      ],
    });
    const cells: number[] = [];
    target.state.doc.descendants((node, pos) => {
      if (node.type.name === 'tableCell') cells.push(pos);
    });
    target.view.dispatch(
      target.state.tr.setSelection(CellSelection.create(target.state.doc, cells[0]!, cells[3]!)),
    );
    changeCase(target, (text) => text.toUpperCase());
    expect(target.getText()).toMatch(/ONE.*TWO.*THREE.*FOUR/s);
  });

  it('makes a toggle heading from the toolbar inside a toggle title', () => {
    const target = make({ type: 'doc', content: [p('Plans')] });
    target.commands.setTextSelection(1);
    type(target, '> ');
    target.commands.setTextSelection({ from: 2, to: 7 });
    setHeading(target, 2);
    expect(json(target).content![0]!.content![0]!.attrs?.level).toBe(2);
    setHeading(target, 2);
    expect(json(target).content![0]!.content![0]!.attrs?.level ?? null).toBeNull();
  });

  it('copies pictures with the words when blocks are picked in the margin', () => {
    const target = make({
      type: 'doc',
      content: [p('Before'), { type: 'image', attrs: { src: 'https://example.org/cat.png', alt: 'cat' } }],
    });
    selectBlocks(target.view, [{ from: 0, to: target.state.doc.content.size }]);
    const data = new DataTransfer();
    const event = new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true });
    target.view.dom.dispatchEvent(event);
    expect(data.getData('text/plain')).toContain('Before');
    expect(data.getData('text/html')).toContain('cat.png');
  });

  it('keeps tag chips right while typing, updating only what changed', () => {
    const target = make({ type: 'doc', content: [p('Plan #garden and #home'), p('nothing'), p('#a #b')] });
    const shown = (set: DecorationSet) =>
      set
        .find()
        .map((item) => `${item.from}-${item.to}`)
        .sort()
        .join(' ');
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let step = 0; step < 400; step++) {
      const size = target.state.doc.content.size;
      const at = 1 + random(Math.max(1, size - 1));
      const action = random(6);
      target.commands.setTextSelection(Math.min(at, size - 1));
      if (action < 3) type(target, ['#', 'a', ' ', 'x', '#t'][random(5)]!);
      else if (action === 3)
        target.commands.deleteRange({ from: Math.max(1, at - 2), to: Math.min(at, size - 1) });
      else if (action === 4) target.commands.splitBlock();
      else target.commands.joinBackward();
      const plugin = target.state.plugins.find((item) =>
        (item as unknown as { key: string }).key.startsWith('tags'),
      );
      const live = (plugin ?? { getState: () => null }).getState(target.state) as DecorationSet | null;
      expect(live && shown(live)).toBe(shown(tagDecorations(target.state.doc)));
    }
  });
});

describe('turn into', () => {
  it('puts a line in the first of several columns', () => {
    const target = make({ type: 'doc', content: [p('Left'), p('After')] });
    turnInto(target, 0, { kind: 'columns', count: 4 });
    const columns = json(target).content![0]!;
    expect(columns.type).toBe('columns');
    expect(columns.content).toHaveLength(4);
    expect(columns.content![0]!.content![0]!.content![0]!.text).toBe('Left');
    expect(json(target).content![1]!.content![0]!.text).toBe('After');
  });

  it('makes a lettered list and a callout', () => {
    const target = make({ type: 'doc', content: [p('First'), p('Second')] });
    turnInto(target, 0, { kind: 'letteredList' });
    const list = json(target).content![0]!;
    expect(list.type).toBe('orderedList');
    expect(list.attrs?.type).toBe('a');
    const second = target.state.doc.child(0).nodeSize;
    turnInto(target, second, { kind: 'callout' });
    expect(json(target).content![1]!.type).toBe('callout');
  });

  it('turns a callout as a whole, its title being its first line', () => {
    const item = (text: string) => ({ type: 'listItem', content: [p(text)] });
    const callout = (title: string | null, ...content: unknown[]) => ({
      type: 'callout',
      attrs: { tone: 'tip', title },
      content,
    });
    const full = callout('Title', p('One'), { type: 'bulletList', content: [item('Dot')] });
    const turned = (block: unknown, target: Parameters<typeof turnInto>[2], ...after: unknown[]) => {
      const editor = make({
        type: 'doc',
        content: [p('Before'), block, ...(after.length ? after : [p('After')])],
      });
      turnInto(editor, 8, target);
      return editor.state.doc.toString().replace('doc(paragraph("Before"), ', '').slice(0, -1);
    };
    const rest = 'paragraph("One"), bulletList(listItem(paragraph("Dot")))';
    const after = ', paragraph("After")';
    expect(turned(full, { kind: 'paragraph' })).toBe(`paragraph("Title"), ${rest}${after}`);
    expect(turned(full, { kind: 'heading', level: 2 })).toBe(`heading("Title"), ${rest}${after}`);
    expect(turned(full, { kind: 'blockquote' })).toBe(`blockquote(paragraph("Title"), ${rest})${after}`);
    expect(turned(full, { kind: 'toggle' })).toBe(
      `details(detailsSummary("Title"), detailsContent(${rest}))${after}`,
    );
    expect(turned(full, { kind: 'bulletList' })).toBe(
      `bulletList(listItem(paragraph("Title"), ${rest}))${after}`,
    );
    expect(turned(full, { kind: 'codeBlock' })).toBe(`codeBlock("Title\\nOne\\nDot")${after}`);
    expect(turned(full, { kind: 'callout' })).toContain('callout(');
    expect(turned(callout(null, p('x = 1')), { kind: 'equation' })).toBe(`blockMath${after}`);
    // a line something links to keeps its id
    const linked = make({
      type: 'doc',
      content: [callout(null, { ...p('One'), attrs: { blockId: 'abc' } }), p('After')],
    });
    turnInto(linked, 0, { kind: 'paragraph' });
    expect(linked.state.doc.firstChild!.attrs.blockId).toBe('abc');
    // only a title, and one next to a list of the same kind
    expect(turned(callout('Alone', p('')), { kind: 'paragraph' })).toBe(`paragraph("Alone")${after}`);
    expect(
      turned(callout(null, p('One')), { kind: 'bulletList' }, { type: 'bulletList', content: [item('Two')] }),
    ).toBe('bulletList(listItem(paragraph("One")), listItem(paragraph("Two")))');
  });

  it('turns every line of a quote rather than only its first', () => {
    const quote = { type: 'blockquote', content: [p('One'), p('Two')] };
    const target = make({ type: 'doc', content: [quote, p('After')] });
    turnInto(target, 0, { kind: 'callout' });
    expect(target.state.doc.toString()).toBe(
      'doc(callout(paragraph("One"), paragraph("Two")), paragraph("After"))',
    );
    turnInto(target, 0, { kind: 'paragraph' });
    expect(target.state.doc.toString()).toBe('doc(paragraph("One"), paragraph("Two"), paragraph("After"))');
  });

  it('colours the whole block rather than its words', () => {
    const target = make({ type: 'doc', content: [p('Shaded')] });
    setBlockBackground(target, [0], 'green');
    const line = json(target).content![0]!;
    expect(line.attrs?.backgroundColor).toBe('green');
    expect(line.content![0]!.marks).toBeUndefined();
    setBlockBackground(target, [0], null);
    expect(json(target).content![0]!.attrs?.backgroundColor ?? null).toBeNull();
  });

  it('colours one item of a list on its own', () => {
    const item = (text: string) => ({ type: 'listItem', content: [p(text)] });
    const target = make({
      type: 'doc',
      content: [{ type: 'bulletList', content: [item('One'), item('Two')] }],
    });
    setBlockBackground(target, [1], 'red');
    const list = json(target).content![0]!;
    expect(list.attrs?.backgroundColor ?? null).toBeNull();
    expect(list.content![0]!.attrs?.backgroundColor).toBe('red');
    expect(list.content![1]!.attrs?.backgroundColor ?? null).toBeNull();
  });

  it('starts a lettered list from a. and a space', () => {
    const target = make({ type: 'doc', content: [p('')] });
    target.commands.setTextSelection(1);
    type(target, 'a. ');
    expect(json(target).content![0]!.attrs?.type).toBe('a');
  });
});

describe('nested lists', () => {
  const item = (text: string, ...nested: unknown[]) => ({ type: 'listItem', content: [p(text), ...nested] });
  const list = (...items: unknown[]) => ({ type: 'bulletList', content: items });
  const press = (target: Editor, key: string) => {
    const event = new KeyboardEvent('keydown', { key });
    target.view.someProp('handleKeyDown', (handler) => handler(target.view, event));
  };
  const endOf = (target: Editor, text: string) => {
    let at = 0;
    target.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === text) at = pos + node.nodeSize;
    });
    return at;
  };

  // the json without the attributes that are all empty, to compare the shape
  const shape = (node: DocNode): unknown => ({
    type: node.type,
    ...(node.text !== undefined ? { text: node.text } : {}),
    ...(node.content?.length ? { content: node.content.map(shape) } : {}),
  });
  const plain = (doc: unknown) => shape(doc as DocNode);

  it('indents the new line, not the item under it, when tab is pressed between them', () => {
    const target = make({ type: 'doc', content: [list(item('One', list(item('Two'))))] });
    target.commands.setTextSelection(endOf(target, 'One'));
    press(target, 'Enter');
    press(target, 'Tab');
    expect(shape(json(target))).toEqual(
      plain({ type: 'doc', content: [list(item('One', list(item(''), item('Two'))))] }),
    );
    // the cursor stays on the line that moved
    expect(target.state.selection.$from.parent.content.size).toBe(0);
    expect(target.state.selection.$from.depth).toBe(5);
  });

  it('takes the new line away again with backspace or delete, keeping the item under it', () => {
    for (const key of ['Backspace', 'Delete']) {
      const target = make({ type: 'doc', content: [list(item('One', list(item('Two'))))] });
      target.commands.setTextSelection(endOf(target, 'One'));
      press(target, 'Enter');
      press(target, key);
      expect(shape(json(target))).toEqual(
        plain({ type: 'doc', content: [list(item('One', list(item('Two'))))] }),
      );
      target.destroy();
    }
  });
});

describe('backspace in a quote', () => {
  const quote = (...lines: unknown[]) => ({ type: 'blockquote', content: lines });
  const press = (target: Editor, key: string) => {
    const event = new KeyboardEvent('keydown', { key });
    target.view.someProp('handleKeyDown', (handler) => handler(target.view, event));
  };
  const startOf = (target: Editor, text: string) => {
    let at = 0;
    target.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === text) at = pos;
    });
    return at;
  };

  it('joins a line to the one above it, keeping the cursor where they meet', () => {
    const target = make({ type: 'doc', content: [quote(p('One'), p('Two'), p('Three'))] });
    const at = startOf(target, 'Three');
    target.commands.setTextSelection(at);
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(blockquote(paragraph("One"), paragraph("TwoThree")))');
    expect(target.state.selection.from).toBe(at - 2);
  });

  it('takes an empty line away without splitting the quote', () => {
    const target = make({ type: 'doc', content: [quote(p('One'), p(''), p('Two'))] });
    target.commands.setTextSelection(startOf(target, 'Two'));
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(blockquote(paragraph("One"), paragraph("Two")))');
    expect(target.state.selection.$from.parentOffset).toBe(0);
  });

  it('brings the line under a quote into it with the cursor at its start', () => {
    const target = make({ type: 'doc', content: [quote(p('One')), p('Two')] });
    target.commands.setTextSelection(startOf(target, 'Two'));
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(blockquote(paragraph("One"), paragraph("Two")))');
    const { $from } = target.state.selection;
    expect($from.parent.textContent).toBe('Two');
    expect($from.parentOffset).toBe(0);
  });
});

describe('home and end', () => {
  it('move to the start and end of the line, and shift selects', () => {
    const target = make({ type: 'doc', content: [p('Hello world'), p('Next')] });
    target.commands.setTextSelection(4);
    const press = (key: string, shiftKey = false, ctrlKey = false) =>
      target.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, ctrlKey, bubbles: true }));
    press('End');
    expect(target.state.selection.head).toBe(12);
    press('Home', true);
    expect(target.state.selection.from).toBe(1);
    expect(target.state.selection.to).toBe(12);
    press('End', false, true);
    expect(target.state.selection.head).toBe(target.state.doc.content.size - 1);
  });
});

describe('the / and @ menus', () => {
  const active = (target: Editor, name: string) => {
    const plugin = target.state.plugins.find((entry) =>
      (entry as unknown as { key: string }).key.startsWith(name),
    );
    return Boolean((plugin?.getState(target.state) as { active?: boolean } | undefined)?.active);
  };

  it('stay away after a space or words that match nothing', () => {
    for (const [char, key] of [
      ['/', 'slashCommand'],
      ['@', 'dateMentionSuggestion'],
    ] as const) {
      const target = make({ type: 'doc', content: [p('')] });
      target.commands.setTextSelection(1);
      type(target, `${char}to`);
      expect(active(target, key)).toBe(true);
      type(target, 'qqzz');
      expect(active(target, key)).toBe(false);
      target.commands.setContent({ type: 'doc', content: [p('')] });
      target.commands.setTextSelection(1);
      type(target, `a ${char} b`);
      expect(active(target, key)).toBe(false);
      // coming back to it later doesn't open it either
      target.commands.setTextSelection(6);
      expect(active(target, key)).toBe(false);
      target.destroy();
    }
  });
});

describe('dates with a time', () => {
  it('reads a time typed after a date', async () => {
    const { typedTime } = await import('./Structure');
    expect(typedTime('today 17:05')).toEqual({ rest: 'today', time: '17:05' });
    expect(typedTime('friday 5pm')).toEqual({ rest: 'friday', time: '17:00' });
    expect(typedTime('next 5')).toBeNull();
    expect(typedTime('today 25:00')).toBeNull();
  });
});

describe('finding words in a folded toggle', () => {
  it('opens the toggle to show the match', async () => {
    const { setFindQuery } = await import('./Blocks');
    const target = make({
      type: 'doc',
      content: [
        {
          type: 'details',
          attrs: { open: false },
          content: [
            { type: 'detailsSummary', content: [{ type: 'text', text: 'Title' }] },
            { type: 'detailsContent', content: [p('hidden treasure')] },
          ],
        },
      ],
    });
    setFindQuery(target.state, target.view.dispatch, 'treasure');
    expect(json(target).content![0]!.attrs?.open).toBe(true);
  });

  it('steps on to matches in folded toggles and callouts, and leaves one matched by its title folded', async () => {
    const { getFindState, setFindQuery, stepFind } = await import('./Blocks');
    const toggle = (title: string, inside: string) => ({
      type: 'details',
      attrs: { open: false },
      content: [
        { type: 'detailsSummary', content: [{ type: 'text', text: title }] },
        { type: 'detailsContent', content: [p(inside)] },
      ],
    });
    const target = make({
      type: 'doc',
      content: [
        p('treasure'),
        toggle('treasure map', 'nothing'),
        toggle('Chest', 'treasure'),
        { type: 'callout', attrs: { tone: 'note', fold: '-', title: 'Cave' }, content: [p('treasure')] },
        p('last treasure'),
      ],
    });
    target.commands.setTextSelection(1);
    setFindQuery(target.state, target.view.dispatch, 'treasure');
    const seen: string[] = [];
    for (let step = 0; step < 5; step++) {
      stepFind(target.state, target.view.dispatch, 1);
      const { from, to } = target.state.selection;
      seen.push(`${getFindState(target.state).current} ${target.state.doc.textBetween(from, to)}`);
    }
    expect(seen).toEqual([1, 2, 3, 4, 0].map((index) => `${index} treasure`));
    const blocks = json(target).content!;
    expect(blocks.slice(1, 4).map((block) => block.attrs?.open ?? block.attrs?.fold)).toEqual([
      false,
      true,
      '+',
    ]);
  });

  it('shows the tab and the code a match is in while it is still being typed', async () => {
    const { setFindQuery } = await import('./Blocks');
    const { showAround } = await import('./showAround');
    const target = make({
      type: 'doc',
      content: [
        {
          type: 'tabs',
          content: [
            { type: 'tab', attrs: { title: 'One' }, content: [p('nothing')] },
            { type: 'tab', attrs: { title: 'Two' }, content: [p('treasure')] },
          ],
        },
        {
          type: 'codeBlock',
          attrs: { language: 'mermaid' },
          content: [{ type: 'text', text: 'graph TD; gold-->B;' }],
        },
      ],
    });
    const dom = target.view.dom;
    const find = (words: string) => {
      setFindQuery(target.state, target.view.dispatch, words);
      showAround(dom.querySelector('.find-match.is-current')!);
    };
    expect(dom.querySelector('.tabs-panels')!.getAttribute('data-active')).toBe('1');
    find('treasure');
    expect(dom.querySelector('.tabs-panels')!.getAttribute('data-active')).toBe('2');
    expect(dom.querySelector('.is-mermaid')!.classList.contains('hide-code')).toBe(true);
    find('gold');
    expect(dom.querySelector('.is-mermaid')!.classList.contains('hide-code')).toBe(false);
  });
});

describe('pasting a list', () => {
  it('fills the empty line it is pasted on rather than going under it', () => {
    const item = (text: string) => ({ type: 'listItem', content: [p(text)] });
    const target = make({
      type: 'doc',
      content: [p('Above'), p(''), p('Below'), { type: 'bulletList', content: [item('One'), item('Two')] }],
    });
    const list = target.state.doc.child(3);
    const at =
      target.state.doc.child(0).nodeSize +
      target.state.doc.child(1).nodeSize +
      target.state.doc.child(2).nodeSize;
    // copied from inside the list, the way selecting its items and copying gives it
    const slice = target.state.doc.slice(at + 2, at + list.nodeSize - 2);
    target.commands.setTextSelection(target.state.doc.child(0).nodeSize + 1);
    const handled = target.view.someProp('handlePaste', (handler) =>
      handler(target.view, new Event('paste') as ClipboardEvent, slice),
    );
    if (!handled) target.view.dispatch(target.state.tr.replaceSelection(slice));
    const types = json(target).content!.map((node) => node.type);
    expect(types.slice(0, 3)).toEqual(['paragraph', 'bulletList', 'paragraph']);
    expect(json(target).content![1]!.content![0]!.content![0]!.content![0]!.text).toBe('One');
  });
});

describe('copying from inside a toggle', () => {
  it('pastes the copied line, not a new toggle around it', async () => {
    const { unwrapHolders } = await import('./MarkdownPaste');
    const target = make({
      type: 'doc',
      content: [
        p('Above'),
        {
          type: 'details',
          content: [
            { type: 'detailsSummary', content: [{ type: 'text', text: 'Title' }] },
            { type: 'detailsContent', content: [p('Inside one'), p('Inside two')] },
          ],
        },
      ],
    });
    let from = 0;
    let to = 0;
    target.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === 'Inside one') from = pos;
      if (node.isText && node.text === 'Inside two') to = pos + node.nodeSize;
    });
    const slice = unwrapHolders(target.state.doc.slice(from, to));
    expect(slice.content.firstChild!.type.name).toBe('paragraph');
    target.commands.setTextSelection(3);
    target.view.dispatch(target.state.tr.replaceSelection(slice));
    expect(json(target).content!.filter((node) => node.type === 'details')).toHaveLength(1);
  });
});

describe('copying words from inside a list item', () => {
  it('pastes only the words, not a list inside the item', async () => {
    const { wordsOnly } = await import('./MarkdownPaste');
    const target = make({
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [{ type: 'listItem', content: [p('Buy fresh bread today')] }],
        },
      ],
    });
    let from = 0;
    target.state.doc.descendants((node, pos) => {
      if (node.isText) from = pos + 'Buy '.length;
    });
    const slice = wordsOnly(target.state.doc.slice(from, from + 'fresh bread'.length));
    expect(slice.openStart).toBe(0);
    expect(slice.content.firstChild!.isText).toBe(true);
    expect(slice.content.firstChild!.text).toBe('fresh bread');
  });

  it('keeps the list when more than one item is copied', async () => {
    const { wordsOnly } = await import('./MarkdownPaste');
    const target = make({
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [p('One')] },
            { type: 'listItem', content: [p('Two')] },
          ],
        },
      ],
    });
    const slice = target.state.doc.slice(4, 13);
    expect(wordsOnly(slice)).toBe(slice);
  });
});

describe('turning a line into a toggle', () => {
  it('folds the blocks under it into the toggle, stopping at the next heading of any level', () => {
    const heading = (level: number, text: string) => ({
      type: 'heading',
      attrs: { level },
      content: [{ type: 'text', text }],
    });
    const target = make({
      type: 'doc',
      content: [
        heading(2, 'Plans'),
        p('One'),
        heading(3, 'Detail'),
        p('Two'),
        heading(2, 'Next'),
        p('Three'),
      ],
    });
    turnInto(target, 0, { kind: 'toggle', level: 2 });
    const doc = json(target);
    expect(doc.content!.map((node) => node.type)).toEqual([
      'details',
      'heading',
      'paragraph',
      'heading',
      'paragraph',
    ]);
    const inside = doc.content![0]!.content![1]!.content!.map((node) => node.type);
    expect(inside).toEqual(['paragraph']);
    expect(doc.content![0]!.attrs?.open).toBe(false);
  });
});

describe('making a toggle of a line with blocks under it', () => {
  const page = (title: string) => ({
    type: 'doc',
    content: [
      p(title),
      p('One'),
      p('Two'),
      { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Next' }] },
      p('Three'),
    ],
  });
  const shape = (target: Editor) => json(target).content!.map((node) => node.type);
  const inside = (target: Editor) =>
    json(target).content![0]!.content![1]!.content!.map((node) => node.content?.[0]?.text ?? '');

  it('folds them in when > is typed in front of it', () => {
    const target = make(page('Plans'));
    target.commands.setTextSelection(1);
    type(target, '> ');
    expect(shape(target)).toEqual(['details', 'heading', 'paragraph']);
    expect(inside(target)).toEqual(['One', 'Two']);
    expect(json(target).content![0]!.attrs?.open).toBe(false);
  });

  it('folds them in from the slash menu too, but a new empty toggle leaves them where they are', async () => {
    const { BLOCK_ITEMS } = await import('./SlashCommand');
    for (const [id, level] of [
      ['toggle', null],
      ['toggleH2', 2],
    ] as const) {
      const run = BLOCK_ITEMS.find((item) => item.id === id)!.run;
      const target = make(page('Plans/tog'));
      target.commands.setTextSelection(10);
      run(target, { from: 6, to: 10 }, {} as SlashOptions);
      expect(shape(target)).toEqual(['details', 'heading', 'paragraph']);
      expect(inside(target)).toEqual(['One', 'Two']);
      expect(json(target).content![0]!.content![0]).toMatchObject({
        attrs: { level },
        content: [{ text: 'Plans' }],
      });
      const empty = make(page('/tog'));
      empty.commands.setTextSelection(5);
      run(empty, { from: 1, to: 5 }, {} as SlashOptions);
      expect(shape(empty)).toEqual(['details', 'paragraph', 'paragraph', 'heading', 'paragraph']);
    }
  });
});

describe('turning several blocks at once', () => {
  it('turns every selected item of a list into a checklist', async () => {
    const { selectedTextBlocks } = await import('./BlockHandle');
    const { turnBlocks } = await import('./EditorMenus');
    const item = (text: string) => ({ type: 'listItem', content: [p(text)] });
    const target = make({
      type: 'doc',
      content: [{ type: 'bulletList', content: [item('One'), item('Two'), item('Three')] }],
    });
    target.commands.setTextSelection({ from: 3, to: target.state.doc.content.size - 3 });
    const range = selectedTextBlocks(target.state)!;
    expect(range).not.toBeNull();
    turnBlocks(target, [range], { kind: 'taskList' });
    const doc = json(target);
    expect(doc.content!.map((node) => node.type)).toEqual(['taskList']);
    expect(doc.content![0]!.content).toHaveLength(3);
  });
});

describe('items of a list taken out of it', () => {
  const item = (text: string, ...under: unknown[]) => ({ type: 'listItem', content: [p(text), ...under] });
  const list = (...items: unknown[]) => ({ type: 'orderedList', content: items });
  const itemAt = (target: Editor, text: string, end = false) => {
    let found = -1;
    target.state.doc.descendants((node, pos) => {
      if (node.type.name === 'listItem' && node.firstChild!.textContent === text)
        found = end ? pos + node.nodeSize : pos;
    });
    return found;
  };

  it('keep their words side by side, in a list in their column', async () => {
    const { turnBlocks } = await import('./EditorMenus');
    const one = make({ type: 'doc', content: [list(item('A'), item('B', list(item('B1'))), item('C'))] });
    turnInto(one, itemAt(one, 'B'), { kind: 'columns', count: 2 });
    expect(one.state.doc.toString()).toBe(
      'doc(orderedList(listItem(paragraph("A"))), columns(column(orderedList(listItem(paragraph("B"), orderedList(listItem(paragraph("B1")))))), column(paragraph)), orderedList(listItem(paragraph("C"))))',
    );
    one.destroy();
    const several = make({ type: 'doc', content: [list(item('A'), item('B'), item('C'))] });
    turnBlocks(several, [{ from: itemAt(several, 'A'), to: itemAt(several, 'B', true) }], {
      kind: 'columns',
      count: 2,
    });
    expect(several.state.doc.toString()).toBe(
      'doc(columns(column(orderedList(listItem(paragraph("A")))), column(orderedList(listItem(paragraph("B"))))), orderedList(listItem(paragraph("C"))))',
    );
    several.commands.undo();
    expect(several.state.doc.toString()).toBe(
      'doc(orderedList(listItem(paragraph("A")), listItem(paragraph("B")), listItem(paragraph("C"))))',
    );
  });

  it('go into one callout as a list', async () => {
    const { turnBlocks } = await import('./EditorMenus');
    const target = make({ type: 'doc', content: [list(item('A'), item('B'), item('C'))] });
    turnBlocks(target, [{ from: itemAt(target, 'B'), to: itemAt(target, 'C', true) }], { kind: 'callout' });
    expect(target.state.doc.toString()).toBe(
      'doc(orderedList(listItem(paragraph("A"))), callout(orderedList(listItem(paragraph("B")), listItem(paragraph("C")))))',
    );
    expect(target.state.selection.$from.parent.textContent).toBe('B');
  });

  it('take the list with them when none is left', () => {
    const target = make({
      type: 'doc',
      content: [list(item('A', list(item('A1'), item('A2'))), item('B')), p('End')],
    });
    const nested = { from: itemAt(target, 'A1'), to: itemAt(target, 'A2', true) };
    selectBlocks(target.view, [nested]);
    target.view.someProp('handleKeyDown', (handler) =>
      handler(target.view, new KeyboardEvent('keydown', { key: 'Backspace' })),
    );
    expect(target.state.doc.toString()).toBe(
      'doc(orderedList(listItem(paragraph("A")), listItem(paragraph("B"))), paragraph("End"))',
    );
    selectBlocks(target.view, [{ from: itemAt(target, 'A'), to: itemAt(target, 'B', true) }]);
    target.view.someProp('handleKeyDown', (handler) =>
      handler(target.view, new KeyboardEvent('keydown', { key: 'Delete' })),
    );
    expect(target.state.doc.toString()).toBe('doc(paragraph("End"))');
  });
});

describe('turning several lines at once', () => {
  it('makes one list of them', async () => {
    const { selectedTextBlocks } = await import('./BlockHandle');
    const { turnBlocks } = await import('./EditorMenus');
    const target = make({ type: 'doc', content: [p('One'), p('Two'), p('Three')] });
    target.commands.setTextSelection({ from: 2, to: target.state.doc.content.size - 2 });
    turnBlocks(target, [selectedTextBlocks(target.state)!], { kind: 'bulletList' });
    const doc = json(target);
    expect(doc.content!.map((node) => node.type)).toEqual(['bulletList']);
    expect(doc.content![0]!.content).toHaveLength(3);
  });
});

describe('blocks inside columns', () => {
  it('turn on their own, inside a toggle in a column too', () => {
    const item = (text: string) => ({ type: 'listItem', content: [p(text)] });
    const target = make({
      type: 'doc',
      content: [
        {
          type: 'columns',
          content: [
            {
              type: 'column',
              content: [
                {
                  type: 'details',
                  attrs: { open: true },
                  content: [
                    { type: 'detailsSummary', content: [{ type: 'text', text: 'Title' }] },
                    {
                      type: 'detailsContent',
                      content: [{ type: 'bulletList', content: [item('Buy milk')] }],
                    },
                  ],
                },
              ],
            },
            { type: 'column', content: [p('Right')] },
          ],
        },
      ],
    });
    let at = 0;
    target.state.doc.descendants((node, pos) => {
      if (node.type.name === 'listItem') at = pos;
    });
    turnInto(target, at, { kind: 'taskList' });
    const toggle = json(target).content![0]!.content![0]!.content![0]!;
    expect(toggle.type).toBe('details');
    expect(toggle.content![1]!.content![0]!.type).toBe('taskList');
  });
});

describe('dragging a block by its handle', () => {
  it('moves the block to where the pointer lets go', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const target = new Editor({
      element: host,
      extensions: createExtensions({
        onBlockMenu: () => {},
        resolvePage: () => null,
        openTag: () => {},
        createChild: () => null,
        openDate: () => {},
        pages: () => [],
        findPages: () => [],
        createPage: () => null,
        renderEmbed: () => {},
      } as never),
      content: { type: 'doc', content: [p('One'), p('Two'), p('Three')] } as never,
    });
    editor = target;
    // the page has no layout here, every block sits at the top, so the pointer is over the first
    target.view.dom.parentElement!.dispatchEvent(
      new MouseEvent('mousemove', { clientX: 0, clientY: 0, bubbles: true }),
    );
    const end = target.state.doc.content.size;
    target.view.posAtCoords = () => ({ pos: end, inside: -1 });
    const handle = host.querySelector<HTMLElement>('.block-handle')!;
    handle.dispatchEvent(
      new PointerEvent('pointerdown', { button: 0, clientX: 0, clientY: 0, bubbles: true }),
    );
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 40, clientY: 40, bubbles: true }));
    expect(document.querySelector('.block-drag-ghost')?.textContent).toBe('One');
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 40, clientY: 40, bubbles: true }));
    expect(json(target).content!.map((node) => node.content![0]!.text)).toEqual(['Two', 'Three', 'One']);
    expect(document.querySelector('.block-drag-ghost')).toBeNull();
    host.remove();
  });
});

describe('pasting words and pictures from another app', () => {
  it('keeps a picture word or libreoffice put on the clipboard as a file', async () => {
    const { DOMParser: PmParser } = await import('@tiptap/pm/model');
    const target = make({ type: 'doc', content: [p('')] });
    const html = new window.DOMParser().parseFromString(
      '<p>Before</p><img src="file:///C:/Users/me/AppData/Local/Temp/msohtmlclip1/01/clip_image001.png"><p>After</p>',
      'text/html',
    );
    const doc = PmParser.fromSchema(target.schema).parse(html.body);
    const types: string[] = [];
    doc.forEach((node) => types.push(node.type.name));
    expect(types).toEqual(['paragraph', 'image', 'paragraph']);
    expect(String(doc.child(1).attrs.src)).toMatch(/^file:\/\/\//);
  });
});

describe('picking blocks in several places', () => {
  const item = (text: string, ...under: unknown[]) => ({ type: 'listItem', content: [p(text), ...under] });
  const list = (...items: unknown[]) => ({ type: 'bulletList', content: items });
  // the innermost block around some words that can be picked, given how many levels up it is
  const block = (target: Editor, text: string, up = 0) => {
    let found = { from: -1, to: -1 };
    target.state.doc.descendants((node, pos) => {
      if (!node.isTextblock || node.textContent !== text) return;
      const $pos = target.state.doc.resolve(pos + 1);
      const depth = $pos.depth - up;
      found = { from: $pos.before(depth), to: $pos.after(depth) };
    });
    return found;
  };
  const picked = async (target: Editor) => {
    const { selectedBlocks } = await import('./BlocksSelection');
    return selectedBlocks(target.state).map(({ from, to }) => target.state.doc.textBetween(from, to, '|'));
  };
  const key = (target: Editor, init: KeyboardEventInit) =>
    target.view.someProp('handleKeyDown', (handler) =>
      handler(target.view, new KeyboardEvent('keydown', init)),
    );
  const lines = (...texts: string[]) => make({ type: 'doc', content: texts.map(p) });
  const text = (target: Editor) => json(target).content!.map((node) => node.content?.[0]?.text ?? '');

  it('deletes them together, and undo brings them back picked', async () => {
    const target = lines('One', 'Two', 'Three', 'Four');
    selectBlocks(target.view, [block(target, 'Three'), block(target, 'One')]);
    expect(await picked(target)).toEqual(['One', 'Three']);
    expect(target.view.dom.querySelectorAll('.is-block-selected')).toHaveLength(2);
    key(target, { key: 'Backspace' });
    expect(text(target)).toEqual(['Two', 'Four']);
    expect(await picked(target)).toEqual([]);
    target.commands.undo();
    expect(text(target)).toEqual(['One', 'Two', 'Three', 'Four']);
    expect(await picked(target)).toEqual(['One', 'Three']);
  });

  it('copies them one after another, and types or pastes in the place of the first', async () => {
    const target = lines('One', 'Two', 'Three');
    selectBlocks(target.view, [block(target, 'One'), block(target, 'Three')]);
    expect(target.state.selection.content().content.toString()).toBe(
      '<paragraph("One"), paragraph("Three")>',
    );
    target.commands.toggleBold();
    expect(target.state.doc.toString()).toBe(
      'doc(paragraph(bold("One")), paragraph("Two"), paragraph(bold("Three")))',
    );
    expect(await picked(target)).toEqual(['One', 'Three']);
    type(target, 'N');
    type(target, 'ew');
    expect(target.state.doc.toString()).toBe('doc(paragraph("New"), paragraph("Two"))');
  });

  it('leaves them with the cursor at the end of the last on escape', async () => {
    const target = lines('One', 'Two', 'Three');
    selectBlocks(target.view, [block(target, 'One'), block(target, 'Two')]);
    key(target, { key: 'Escape' });
    expect(await picked(target)).toEqual([]);
    expect(target.state.selection.$from.parent.textContent).toBe('Two');
    expect(target.state.selection.$from.parentOffset).toBe(3);
  });

  it('lets go of one that is clicked again, and of a toggle for a line in it', async () => {
    const { withOrWithout } = await import('./BlocksSelection');
    const target = make({
      type: 'doc',
      content: [
        p('One'),
        p('Two'),
        p('Three'),
        {
          type: 'details',
          content: [
            { type: 'detailsSummary', content: [{ type: 'text', text: 'Fold' }] },
            { type: 'detailsContent', content: [p('In')] },
          ],
        },
      ],
    });
    const { doc } = target.state;
    const all = withOrWithout(
      doc,
      [{ from: block(target, 'One').from, to: block(target, 'Three').to }],
      block(target, 'Fold', 1).from,
    );
    expect(all).toEqual([{ from: 0, to: doc.content.size }]);
    const without = withOrWithout(doc, all, block(target, 'Two').from);
    selectBlocks(target.view, without);
    expect(await picked(target)).toEqual(['One', 'Three|Fold|In']);
    selectBlocks(target.view, withOrWithout(doc, without, block(target, 'In').from));
    expect(await picked(target)).toEqual(['One', 'Three']);
  });

  it('takes whole blocks from one to another at the depth they share', async () => {
    const { blocksBetween, selectionAsBlocks } = await import('./BlocksSelection');
    const target = make({
      type: 'doc',
      content: [p('Top'), list(item('A', list(item('A1'), item('A2'))), item('B'), item('C')), p('End')],
    });
    const { doc } = target.state;
    const words = ({ from, to }: { from: number; to: number }) => doc.textBetween(from, to, '|');
    const at = (text: string) => block(target, text, 1).from;
    expect(words(blocksBetween(doc, at('A1'), at('A2')))).toBe('A1|A2');
    expect(words(blocksBetween(doc, at('A2'), at('A')))).toBe('A|A1|A2');
    expect(words(blocksBetween(doc, at('B'), at('A2')))).toBe('A|A1|A2|B');
    expect(words(blocksBetween(doc, block(target, 'Top').from, at('B')))).toBe('Top|A|A1|A2|B|C');
    // words picked before count as the blocks they are in
    const word = block(target, 'A2');
    target.commands.setTextSelection({ from: word.from + 1, to: word.from + 2 });
    const pieces = [{ from: word.from + 1, to: word.from + 2 }];
    expect(selectionAsBlocks(target.state, pieces).map(words)).toEqual(['A2']);
  });

  it('turns each of them, one undo taking it all back', async () => {
    const { turnBlocks } = await import('./EditorMenus');
    const target = lines('One', 'Two', 'Three', 'Four', 'Five');
    const before = target.state.doc.toString();
    const blocks = ['One', 'Three', 'Five'].map((name) => block(target, name));
    turnBlocks(target, blocks, { kind: 'toggle' });
    // each takes in what is under it down to the next one
    expect(json(target).content!.map((node) => node.type)).toEqual(['details', 'details', 'details']);
    expect(target.state.doc.child(0).textContent).toBe('OneTwo');
    target.commands.undo();
    expect(target.state.doc.toString()).toBe(before);
    turnBlocks(target, blocks, { kind: 'heading', level: 2 });
    expect(json(target).content!.map((node) => node.type)).toEqual([
      'heading',
      'paragraph',
      'heading',
      'paragraph',
      'heading',
    ]);
    target.commands.undo();
    // side by side they come together where the first one is
    turnBlocks(target, blocks, { kind: 'columns', count: 3 });
    expect(target.state.doc.toString()).toBe(
      'doc(columns(column(paragraph("One")), column(paragraph("Three")), column(paragraph("Five"))), paragraph("Two"), paragraph("Four"))',
    );
    target.commands.undo();
    expect(target.state.doc.toString()).toBe(before);
  });

  it('moves each of them past the block beside it with the keyboard', async () => {
    const target = lines('One', 'Two', 'Three', 'Four', 'Five');
    selectBlocks(target.view, [block(target, 'One'), block(target, 'Three'), block(target, 'Five')]);
    key(target, { key: 'ArrowUp', altKey: true, shiftKey: true });
    expect(text(target)).toEqual(['One', 'Three', 'Two', 'Five', 'Four']);
    expect(await picked(target)).toEqual(['One|Three', 'Five']);
    key(target, { key: 'ArrowDown', altKey: true, shiftKey: true });
    expect(text(target)).toEqual(['Two', 'One', 'Three', 'Four', 'Five']);
    expect(await picked(target)).toEqual(['One|Three', 'Five']);
  });

  it('takes them out of where they were, the lists they came from with their last item', async () => {
    const { takeOut } = await import('./ColumnGrip');
    const { blocksSlice } = await import('./wholeBlocks');
    const target = make({
      type: 'doc',
      content: [list(item('A')), p('Mid'), list(item('B'), item('C')), p('End')],
    });
    const items = [block(target, 'A', 1), block(target, 'C', 1)];
    expect(blocksSlice(target.state.doc, items).content.toString()).toBe(
      '<listItem(paragraph("A")), listItem(paragraph("C"))>',
    );
    expect(
      blocksSlice(target.state.doc, [items[0]!, block(target, 'Mid'), items[1]!]).content.toString(),
    ).toBe('<bulletList(listItem(paragraph("A"))), paragraph("Mid"), bulletList(listItem(paragraph("C")))>');
    expect(takeOut(target.state.tr, items).doc.toString()).toBe(
      'doc(paragraph("Mid"), bulletList(listItem(paragraph("B"))), paragraph("End"))',
    );
  });

  it('keeps the places of blocks in a layout that opens up into plain ones', () => {
    const column = (...content: unknown[]) => ({ type: 'column', content });
    const target = make({
      type: 'doc',
      content: [{ type: 'columns', content: [column(p('A'), p('B')), column(p('C'))] }],
    });
    selectBlocks(target.view, [block(target, 'A'), block(target, 'C')]);
    key(target, { key: 'Delete' });
    expect(target.state.doc.toString()).toBe('doc(paragraph("B"))');
  });
});

describe('picking words in several places', () => {
  it('copies every piece kept with ctrl, in page order', async () => {
    const { allPieces, keepPiece, piecesForClipboard } = await import('./MultiSelect');
    const target = make({ type: 'doc', content: [p('Alpha beta'), p('Gamma delta'), p('Epsilon')] });
    // "beta" picked first, then "Epsilon" with ctrl held
    target.view.dispatch(keepPiece(target.state.tr, { from: 7, to: 11 }, target.state));
    const end = target.state.doc.content.size - 1;
    target.commands.setTextSelection({ from: end - 7, to: end });
    const pieces = allPieces(target.state);
    expect(pieces).toHaveLength(2);
    expect(piecesForClipboard(target.view, pieces).text).toBe('beta\nEpsilon');
    // an edit lets the kept pieces go
    target.commands.insertContent('!');
    expect(allPieces(target.state)).toHaveLength(0);
  });
});

describe('columns', () => {
  it('move a column to another place among the others', async () => {
    const { moveColumn } = await import('./ColumnGrip');
    const column = (text: string) => ({ type: 'column', content: [p(text)] });
    const target = make({
      type: 'doc',
      content: [{ type: 'columns', content: [column('A'), column('B'), column('C')] }],
    });
    // a position inside the first column
    moveColumn(target.state, target.view.dispatch, 2, 2);
    const texts = json(target).content![0]!.content!.map((item) => item.content![0]!.content![0]!.text);
    expect(texts).toEqual(['B', 'C', 'A']);
  });
});

describe('html blocks', () => {
  it('draw their page in a frame that runs no scripts once the preview is on', async () => {
    const code = (preview: boolean | null) => ({
      type: 'doc',
      content: [
        {
          type: 'codeBlock',
          attrs: { language: 'html', preview },
          content: [{ type: 'text', text: '<b>Hi</b><script>parent.hacked = 1</script>' }],
        },
      ],
    });
    const plain = make(code(null));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(plain.view.dom.querySelector('iframe')).toBeNull();
    plain.destroy();
    const target = make(code(true));
    await new Promise((resolve) => setTimeout(resolve, 400));
    const frame = target.view.dom.querySelector('iframe')!;
    expect(frame).not.toBeNull();
    expect(frame.getAttribute('sandbox')).toBe('allow-same-origin');
    expect(frame.srcdoc).toContain('<b>Hi</b>');
    expect(target.view.dom.querySelector('.code-block')!.classList.contains('hide-code')).toBe(true);
    // turning it off brings the code back and takes the frame away
    target.view.dispatch(target.state.tr.setNodeMarkup(0, undefined, { language: 'html', preview: null }));
    expect(target.view.dom.querySelector('.code-block')!.classList.contains('hide-code')).toBe(false);
    expect(target.view.dom.querySelector('iframe')).toBeNull();
  });
});

describe('a link to a block pasted as text', () => {
  it('goes in as the link, to the page it names, with the block after #', () => {
    const target = new Editor({
      element: document.createElement('div'),
      extensions: createExtensions({
        onBlockMenu: () => {},
        resolvePage: () => null,
        openTag: () => {},
        createChild: () => null,
        openDate: () => {},
        pages: () => [],
        findPages: () => [],
        createPage: () => null,
        renderEmbed: () => null,
        getTitle: () => 'Notes',
        subscribe: () => () => {},
        resolveTarget: (name: string) => (name === 'Notes' ? 'notes-id' : null),
      } as never),
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
    });
    editor = target;
    target.view.pasteText('[[Notes#^abc123]]');
    const link = json(target).content?.[0]?.content?.[0];
    expect(link?.type).toBe('pageLink');
    expect(link?.attrs).toMatchObject({ id: 'notes-id', anchor: '^abc123' });
  });
});

describe('a repeating task ticked in the page', () => {
  it('comes round again just above it', async () => {
    const { markdownToDoc } = await import('../../core/markdown/parse');
    const target = make(markdownToDoc('- [ ] Water plants [[2026-11-20]] 🔁 every day\n'));
    let item = -1;
    target.state.doc.descendants((node, pos) => {
      if (node.type.name === 'taskItem' && item === -1) item = pos;
    });
    const node = target.state.doc.nodeAt(item)!;
    target.view.dispatch(target.state.tr.setNodeMarkup(item, undefined, { ...node.attrs, checked: true }));
    const items: Array<{ checked: boolean; date: string }> = [];
    target.state.doc.descendants((child) => {
      if (child.type.name !== 'taskItem') return true;
      let date = '';
      child.descendants((inner) => {
        if (inner.type.name === 'dateMention') date = String(inner.attrs.date);
      });
      items.push({ checked: child.attrs.checked === true, date });
      return false;
    });
    expect(items).toHaveLength(2);
    expect(items[0]!.checked).toBe(false);
    expect(items[0]!.date > '2026-11-20').toBe(true);
    expect(items[1]).toEqual({ checked: true, date: '2026-11-20' });
  });
});

describe('a plugin item picked in the / menu', () => {
  it('puts its markdown where the slash was typed, or calls its run', async () => {
    const { slashBlock } = await import('../plugins/index');
    const { addPluginBlock } = await import('../plugins/registry');
    const { filterBlocks, runSlashItem } = await import('./SlashCommand');
    let ran = 0;
    const remove = [
      addPluginBlock(
        'test',
        slashBlock('test', { id: 'sig', title: 'Signature', markdown: '**Best**, Ana' }),
      ),
      addPluginBlock('test', slashBlock('test', { id: 'ping', title: 'Ping', run: () => ran++ })),
      addPluginBlock('test', slashBlock('test', { id: 'card', title: 'Card', markdown: '## Card\n\nBody' })),
      addPluginBlock('test', slashBlock('test', { id: 'blank', title: 'Blank', markdown: '' })),
    ];
    try {
      expect(filterBlocks('Signature').map((item) => item.id)).toContain('plugin:test:sig');
      const target = make({ type: 'doc', content: [p('Hi /Signature')] });
      runSlashItem(target, { from: 4, to: 14 }, 'plugin:test:sig', { createChild: () => null });
      expect(target.state.doc.textContent).toBe('Hi Best, Ana');
      expect(target.state.doc.firstChild?.child(1).marks[0]?.type.name).toBe('bold');
      // one undo brings the typed slash back
      target.commands.undo();
      expect(target.state.doc.textContent).toBe('Hi /Signature');

      // empty markdown only takes the slash away
      target.commands.setContent({ type: 'doc', content: [p('Hi /Blank')] });
      runSlashItem(target, { from: 4, to: 10 }, 'plugin:test:blank', { createChild: () => null });
      expect(target.state.doc.textContent).toBe('Hi ');

      target.commands.setContent({ type: 'doc', content: [p('/Ping')] });
      runSlashItem(target, { from: 1, to: 6 }, 'plugin:test:ping', { createChild: () => null });
      expect(ran).toBe(1);
      expect(target.state.doc.textContent).toBe('');

      // several blocks take the place of the line the slash was alone on
      target.commands.setContent({ type: 'doc', content: [p('Above'), p('/Card')] });
      runSlashItem(target, { from: 8, to: 13 }, 'plugin:test:card', { createChild: () => null });
      expect(json(target).content?.map((block) => block.type)).toEqual(['paragraph', 'heading', 'paragraph']);
      expect(target.state.doc.textContent).toBe('AboveCardBody');
    } finally {
      remove.forEach((cleanup) => cleanup());
    }
  });
});

describe('dropping a dragged block', () => {
  const rect = (top: number, bottom: number) => new DOMRect(0, top, 600, bottom - top);

  // a page laid out by hand, there is no layout here: each block from top to bottom, given by its position
  function page(content: unknown[], places: Array<[number, number, number]>) {
    const host = document.createElement('div');
    document.body.append(host);
    const target = new Editor({
      element: host,
      extensions: createExtensions({
        onBlockMenu: () => {},
        resolvePage: () => null,
        openTag: () => {},
        createChild: () => null,
        openDate: () => {},
        pages: () => [],
        findPages: () => [],
        createPage: () => null,
        renderEmbed: () => {},
      } as never),
      content: { type: 'doc', content } as never,
    });
    editor = target;
    for (const [pos, top, bottom] of places) {
      const dom = target.view.nodeDOM(pos) as HTMLElement;
      dom.getBoundingClientRect = () => rect(top, bottom);
    }
    const bottom = Math.max(...places.map(([, , end]) => end));
    target.view.dom.getBoundingClientRect = () => rect(0, bottom);
    return { host, target };
  }

  // drags the first block by its handle and lets go at height y
  async function dragFirst(host: HTMLElement, y: number) {
    host.firstElementChild!.dispatchEvent(
      new MouseEvent('mousemove', { clientX: 10, clientY: 5, bubbles: true }),
    );
    const handle = host.querySelector<HTMLElement>('.block-handle')!;
    handle.dispatchEvent(
      new PointerEvent('pointerdown', { button: 0, clientX: 0, clientY: 5, bubbles: true }),
    );
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 40, clientY: y, bubbles: true }));
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 40, clientY: y, bubbles: true }));
    host.remove();
  }

  const texts = (target: Editor) => json(target).content!.map((node) => node.content![0]!.text);

  // one, two and three are 20 pixels each, three starts at position 10 and its text at 11
  const lines = (): [unknown[], Array<[number, number, number]>] => [
    [p('One'), p('Two'), p('Three')],
    [
      [0, 0, 20],
      [5, 20, 40],
      [10, 40, 60],
    ],
  ];

  it('goes in below the last block when let go under it, outside the text', async () => {
    const { host, target } = page(...lines());
    // the text has no position for a point outside it
    target.view.posAtCoords = () => null;
    await dragFirst(host, 200);
    expect(texts(target)).toEqual(['Two', 'Three', 'One']);
  });

  it('goes below a block let go over its lower half and above it over its upper half', async () => {
    const lower = page(...lines());
    lower.target.view.posAtCoords = () => ({ pos: 11, inside: 10 });
    await dragFirst(lower.host, 55);
    expect(texts(lower.target)).toEqual(['Two', 'Three', 'One']);
    lower.target.destroy();

    const upper = page(...lines());
    upper.target.view.posAtCoords = () => ({ pos: 11, inside: 10 });
    await dragFirst(upper.host, 45);
    expect(texts(upper.target)).toEqual(['Two', 'One', 'Three']);
  });

  it('goes in at the end of the page in the other half of a split, let go under its text', async () => {
    const source = page(...lines());
    const other = page(...lines());
    // the other page sits in its own scrolling half, and the pointer is in the room under its text
    const scroller = document.createElement('div');
    scroller.className = 'page-scroll';
    document.body.append(scroller);
    scroller.append(other.host);
    other.target.view.posAtCoords = () => null;
    const elementFromPoint = document.elementFromPoint;
    document.elementFromPoint = () => scroller;
    try {
      await dragFirst(source.host, 200);
    } finally {
      document.elementFromPoint = elementFromPoint;
      scroller.remove();
    }
    expect(texts(source.target)).toEqual(['Two', 'Three']);
    expect(texts(other.target)).toEqual(['One', 'Two', 'Three', 'One']);
    other.target.destroy();
  });

  it('goes in under the last block of a column shorter than the one beside it', async () => {
    const column = (...lines: string[]) => ({ type: 'column', content: lines.map(p) });
    const { host, target } = page(
      [p('X'), { type: 'columns', content: [column('A', 'B'), column('C')] }],
      [
        [0, 0, 20],
        [3, 20, 60],
        [4, 20, 60],
        [5, 20, 40],
        [8, 40, 60],
        [12, 20, 60],
        [13, 20, 40],
      ],
    );
    // the point under C is in the second column, after its text
    target.view.posAtCoords = () => ({ pos: 16, inside: 12 });
    await dragFirst(host, 50);
    const columns = json(target).content!;
    expect(columns).toHaveLength(1);
    expect(columns[0]!.content!.map((part) => part.content!.map((line) => line.content![0]!.text))).toEqual([
      ['A', 'B'],
      ['C', 'X'],
    ]);
  });

  const item = (text: string) => ({ type: 'listItem', content: [p(text)] });
  const items = (target: Editor, at = 0) =>
    json(target).content![at]!.content!.map((li) => li.content!.map((line) => line.content![0]!.text));
  // a, b and c are items of a list 20 pixels each, at positions 1, 6 and 11, their lines one further on
  const list = (before: unknown[] = []): Array<[number, number, number]> => {
    const shift = before.length ? 3 : 0;
    const top = shift ? 20 : 0;
    return [
      ...(shift ? ([[0, 0, 20]] as Array<[number, number, number]>) : []),
      [shift, top, top + 60],
      ...[1, 6, 11].flatMap((pos, index): Array<[number, number, number]> => [
        [shift + pos, top + index * 20, top + index * 20 + 20],
        [shift + pos + 1, top + index * 20, top + index * 20 + 20],
      ]),
    ];
  };

  it('puts an item of a list let go under the list that ends the page at the end of that list', async () => {
    const { host, target } = page(
      [{ type: 'bulletList', content: [item('a'), item('b'), item('c')] }],
      list(),
    );
    target.view.posAtCoords = () => null;
    await dragFirst(host, 200);
    expect(json(target).content).toHaveLength(1);
    expect(items(target)).toEqual([['b'], ['c'], ['a']]);
  });

  it('keeps a line let go over an item of a list with that item', async () => {
    const lines = [p('X')];
    const { host, target } = page(
      [...lines, { type: 'bulletList', content: [item('a'), item('b'), item('c')] }],
      list(lines),
    );
    // over the lower half of b, whose line starts at position 10
    target.view.posAtCoords = () => ({ pos: 11, inside: 10 });
    await dragFirst(host, 55);
    expect(json(target).content).toHaveLength(1);
    expect(items(target)).toEqual([['a'], ['b', 'X'], ['c']]);
  });
});

describe('adding a divider', () => {
  const add = async (target: Editor, text: string, from = 0) => {
    const { runSlashItem } = await import('./SlashCommand');
    let at = -1;
    target.state.doc.descendants((node, pos) => {
      if (at < 0 && node.isTextblock && node.textContent === text) at = pos + 1 + from;
    });
    target.commands.setTextSelection(at + 4);
    runSlashItem(target, { from: at, to: at + 4 }, 'divider', { createChild: () => null });
  };
  const caret = (target: Editor) => {
    const { selection } = target.state;
    expect(selection.constructor.name).toBe('TextSelection');
    return [selection.$from.parent.textContent, selection.$from.parentOffset, selection.empty];
  };
  const item = (text: string) => ({ type: 'listItem', content: [p(text)] });

  it('leaves an empty line under it with the caret, whatever comes after', async () => {
    const below = [
      p('Below'),
      { type: 'bulletList', content: [item('Item')] },
      { type: 'callout', content: [p('Words')] },
      { type: 'horizontalRule' },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Head' }] },
    ];
    for (const block of below) {
      const target = make({ type: 'doc', content: [p('Above'), p('/div'), block] });
      await add(target, '/div');
      expect(json(target).content!.map((node) => node.type)).toEqual([
        'paragraph',
        'horizontalRule',
        'paragraph',
        block.type,
      ]);
      expect(caret(target)).toEqual(['', 0, true]);
      target.destroy();
    }
  });

  it('uses the empty line that is there, and makes one at the end of the page', async () => {
    for (const lines of [[p('/div'), p('')], [p('/div')]]) {
      const target = make({ type: 'doc', content: lines });
      await add(target, '/div');
      expect(target.state.doc.toString()).toBe('doc(horizontalRule, paragraph)');
      expect(caret(target)).toEqual(['', 0, true]);
      target.destroy();
    }
  });

  it('comes after the words before it, and before the words after it', async () => {
    const end = make({ type: 'doc', content: [p('Words /div'), p('Below')] });
    await add(end, 'Words /div', 6);
    expect(end.state.doc.toString()).toBe(
      'doc(paragraph("Words "), horizontalRule, paragraph, paragraph("Below"))',
    );
    expect(caret(end)).toEqual(['', 0, true]);
    end.destroy();
    const middle = make({ type: 'doc', content: [p('One /divtwo')] });
    await add(middle, 'One /divtwo', 4);
    expect(middle.state.doc.toString()).toBe('doc(paragraph("One "), horizontalRule, paragraph("two"))');
    expect(caret(middle)).toEqual(['two', 0, true]);
  });

  it('stays in the list item or quote it was asked for in', async () => {
    const list = make({
      type: 'doc',
      content: [{ type: 'bulletList', content: [item('/div'), item('Two')] }],
    });
    await add(list, '/div');
    expect(list.state.doc.childCount).toBe(1);
    expect(caret(list)).toEqual(['', 0, true]);
    list.destroy();
    const quote = make({
      type: 'doc',
      content: [{ type: 'blockquote', content: [p('One'), p('/div')] }, p('B')],
    });
    await add(quote, '/div');
    expect(quote.state.doc.toString()).toBe(
      'doc(blockquote(paragraph("One"), horizontalRule, paragraph), paragraph("B"))',
    );
    expect(caret(quote)).toEqual(['', 0, true]);
  });
});

describe('backspace and delete beside a divider', () => {
  const hr = { type: 'horizontalRule' };
  const quote = (...lines: unknown[]) => ({ type: 'blockquote', content: lines });
  const bullets = (...texts: string[]) => ({
    type: 'bulletList',
    content: texts.map((text) => ({ type: 'listItem', content: [p(text)] })),
  });
  const tasks = (...texts: string[]) => ({
    type: 'taskList',
    content: texts.map((text) => ({ type: 'taskItem', attrs: { checked: false }, content: [p(text)] })),
  });
  const press = (target: Editor, key: string) => {
    const event = new KeyboardEvent('keydown', { key });
    target.view.someProp('handleKeyDown', (handler) => handler(target.view, event));
  };
  // the position of the start or end of the first line holding the text, an empty one for no text
  const at = (target: Editor, text: string, end = false) => {
    let found = -1;
    target.state.doc.descendants((node, pos) => {
      if (found < 0 && node.isTextblock && node.textContent === text)
        found = end ? pos + 1 + node.content.size : pos + 1;
    });
    return found;
  };
  const caret = (target: Editor) => {
    const { selection } = target.state;
    expect(selection.empty).toBe(true);
    expect(selection.constructor.name).toBe('TextSelection');
    return { text: selection.$from.parent.textContent, offset: selection.$from.parentOffset };
  };

  it('takes the divider away with backspace on an empty line under it, keeping the caret there', () => {
    const target = make({ type: 'doc', content: [p('A'), hr, p('')] });
    target.commands.setTextSelection(at(target, ''));
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(paragraph("A"), paragraph)');
    expect(caret(target)).toEqual({ text: '', offset: 0 });
  });

  it('takes the divider away with backspace at the start of a line under it', () => {
    const target = make({ type: 'doc', content: [p('A'), hr, p('B')] });
    target.commands.setTextSelection(at(target, 'B'));
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(paragraph("A"), paragraph("B"))');
    expect(caret(target)).toEqual({ text: 'B', offset: 0 });
  });

  it('takes the divider away with backspace when nothing is above it', () => {
    const target = make({ type: 'doc', content: [hr, p('')] });
    target.commands.setTextSelection(at(target, ''));
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(paragraph)');
    expect(caret(target)).toEqual({ text: '', offset: 0 });
  });

  it('takes the divider away with delete on an empty line above it', () => {
    const target = make({ type: 'doc', content: [p(''), hr, p('B')] });
    target.commands.setTextSelection(at(target, ''));
    press(target, 'Delete');
    expect(target.state.doc.toString()).toBe('doc(paragraph, paragraph("B"))');
    expect(caret(target)).toEqual({ text: '', offset: 0 });
  });

  it('takes the divider away with delete at the end of a line above it', () => {
    const target = make({ type: 'doc', content: [p('A'), hr, p('B')] });
    target.commands.setTextSelection(at(target, 'A', true));
    press(target, 'Delete');
    expect(target.state.doc.toString()).toBe('doc(paragraph("A"), paragraph("B"))');
    expect(caret(target)).toEqual({ text: 'A', offset: 1 });
  });

  it('takes the divider away with delete at the end of a list or task above it', () => {
    for (const block of [bullets('One', 'Two'), tasks('One', 'Two')]) {
      const target = make({ type: 'doc', content: [block, hr, p('B')] });
      target.commands.setTextSelection(at(target, 'Two', true));
      press(target, 'Delete');
      expect(target.state.doc.childCount).toBe(2);
      expect(target.state.doc.child(0).eq(target.schema.nodeFromJSON(block))).toBe(true);
      expect(target.state.doc.child(1).textContent).toBe('B');
      expect(caret(target)).toEqual({ text: 'Two', offset: 3 });
      target.destroy();
    }
  });

  it('takes the divider away with delete at the end of a quote, rather than moving it inside', () => {
    const target = make({ type: 'doc', content: [quote(p('One')), hr, p('B')] });
    target.commands.setTextSelection(at(target, 'One', true));
    press(target, 'Delete');
    expect(target.state.doc.toString()).toBe('doc(blockquote(paragraph("One")), paragraph("B"))');
    expect(caret(target)).toEqual({ text: 'One', offset: 3 });
  });

  it('takes a divider inside a quote away with either key', () => {
    const backspace = make({ type: 'doc', content: [quote(p('One'), hr, p(''))] });
    backspace.commands.setTextSelection(at(backspace, ''));
    press(backspace, 'Backspace');
    expect(backspace.state.doc.toString()).toBe('doc(blockquote(paragraph("One"), paragraph))');
    backspace.destroy();
    const del = make({ type: 'doc', content: [quote(p(''), hr, p('Two'))] });
    del.commands.setTextSelection(at(del, ''));
    press(del, 'Delete');
    expect(del.state.doc.toString()).toBe('doc(blockquote(paragraph, paragraph("Two")))');
  });

  it('still clears the bullet first on backspace at the start of a list under a divider', () => {
    const target = make({ type: 'doc', content: [p('A'), hr, bullets('One')] });
    target.commands.setTextSelection(at(target, 'One'));
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(paragraph("A"), horizontalRule, paragraph("One"))');
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(paragraph("A"), paragraph("One"))');
    expect(caret(target)).toEqual({ text: 'One', offset: 0 });
  });

  it('gives the dashes back on backspace right after typing a divider', () => {
    const target = make({ type: 'doc', content: [p('')] });
    target.commands.setTextSelection(1);
    type(target, '---');
    expect(target.state.doc.firstChild?.type.name).toBe('horizontalRule');
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(paragraph("---"))');
  });

  it('leaves a picked divider to be deleted as before', () => {
    const target = make({ type: 'doc', content: [p('A'), hr, p('B')] });
    target.commands.setNodeSelection(at(target, 'A', true) + 1);
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(paragraph("A"), paragraph("B"))');
  });
});

describe('deleting columns', () => {
  const column = (...lines: string[]) => ({ type: 'column', content: lines.map(p) });
  const layout = (...columns: unknown[]) => ({ type: 'columns', content: columns });
  const press = (target: Editor, key: string) => {
    const event = new KeyboardEvent('keydown', { key });
    target.view.someProp('handleKeyDown', (handler) => handler(target.view, event));
  };
  // the position of the start or end of the first line holding the text, an empty one for no text
  const at = (target: Editor, text: string, end = false) => {
    let found = -1;
    target.state.doc.descendants((node, pos) => {
      if (found < 0 && node.isTextblock && node.textContent === text)
        found = end ? pos + 1 + node.content.size : pos + 1;
    });
    return found;
  };
  const caret = (target: Editor) => {
    const { selection } = target.state;
    expect(selection.empty).toBe(true);
    return { text: selection.$from.parent.textContent, offset: selection.$from.parentOffset };
  };
  const rect = (top: number, bottom: number) =>
    ({ top, bottom, left: 0, right: 600, width: 600, height: bottom - top, x: 0, y: top }) as DOMRect;

  it('picks the whole layout when the margin drag passes over its row, and backspace removes it', async () => {
    const { blocksIn } = await import('./BlockSelect');
    const { selectedBlocks } = await import('./BlocksSelection');
    const target = make({
      type: 'doc',
      content: [p('Above'), layout(column('A'), column('B')), p('Below')],
    });
    // happy-dom has no layout: the line above and below sit apart from the row of columns
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const text = this.textContent ?? '';
      if (text === 'Above') return rect(0, 20);
      if (text === 'Below') return rect(100, 120);
      return rect(40, 80);
    });
    const range = blocksIn(target.view, { top: 50, bottom: 60, left: 0, right: 600 });
    spy.mockRestore();
    const columnsPos = at(target, 'Above', true) + 1;
    expect(range).toEqual({ from: columnsPos, to: columnsPos + target.state.doc.child(1).nodeSize });
    selectBlocks(target.view, [range!]);
    expect(selectedBlocks(target.state)).toEqual([range]);
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(paragraph("Above"), paragraph("Below"))');
  });

  it('removes picked columns, the last one left becoming plain blocks again', () => {
    const target = make({ type: 'doc', content: [layout(column('A'), column('B'), column('C'))] });
    const columns = target.state.doc.child(0);
    // the first two columns picked
    const from = 1;
    const to = from + columns.child(0).nodeSize + columns.child(1).nodeSize;
    selectBlocks(target.view, [{ from, to }]);
    press(target, 'Delete');
    expect(target.state.doc.toString()).toBe('doc(paragraph("C"))');
    // one step, so one undo brings the layout back
    target.commands.undo();
    expect(target.state.doc.toString()).toBe(
      'doc(columns(column(paragraph("A")), column(paragraph("B")), column(paragraph("C"))))',
    );
  });

  it('takes a column away with every block in it, keeping the others', () => {
    const target = make({
      type: 'doc',
      content: [layout(column('A', 'A2'), column('B'), column('C'))],
    });
    const from = at(target, 'A') - 1;
    selectBlocks(target.view, [{ from, to: at(target, 'A2', true) + 1 }]);
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(columns(column(paragraph("B")), column(paragraph("C"))))');
  });

  it('removes an empty column with backspace, the caret going to the end of the column before', () => {
    const target = make({ type: 'doc', content: [layout(column('A'), column('B'), column(''))] });
    target.commands.setTextSelection(at(target, ''));
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(columns(column(paragraph("A")), column(paragraph("B"))))');
    expect(caret(target)).toEqual({ text: 'B', offset: 1 });
  });

  it('unwraps the layout when backspace empties it down to one column', () => {
    const target = make({ type: 'doc', content: [p('X'), layout(column('A', 'A2'), column(''))] });
    target.commands.setTextSelection(at(target, ''));
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(paragraph("X"), paragraph("A"), paragraph("A2"))');
    expect(caret(target)).toEqual({ text: 'A2', offset: 2 });
  });

  it('removes an empty first column with backspace, the caret going to the next one', () => {
    const target = make({ type: 'doc', content: [layout(column(''), column('B'), column('C'))] });
    target.commands.setTextSelection(at(target, ''));
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(columns(column(paragraph("B")), column(paragraph("C"))))');
    expect(caret(target)).toEqual({ text: 'B', offset: 0 });
  });

  it('removes a whole empty layout from the keyboard', () => {
    const target = make({ type: 'doc', content: [p('X'), layout(column(''), column(''))] });
    target.commands.setTextSelection(at(target, ''));
    // the first column goes and the one left is a plain empty line, which goes like any other
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(paragraph("X"), paragraph)');
    expect(caret(target)).toEqual({ text: '', offset: 0 });
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(paragraph("X"))');
  });

  it('removes an empty column with delete, the caret going to the start of the next one', () => {
    const target = make({ type: 'doc', content: [layout(column('A'), column(''), column('C'))] });
    target.commands.setTextSelection(at(target, ''));
    press(target, 'Delete');
    expect(target.state.doc.toString()).toBe('doc(columns(column(paragraph("A")), column(paragraph("C"))))');
    expect(caret(target)).toEqual({ text: 'C', offset: 0 });
  });

  it('keeps a column that still has other blocks, and turns an empty heading into a line first', () => {
    const target = make({
      type: 'doc',
      content: [
        layout(column('A', ''), {
          type: 'column',
          content: [{ type: 'heading', attrs: { level: 2 } }],
        }),
      ],
    });
    target.commands.setTextSelection(at(target, ''));
    press(target, 'Backspace');
    expect(target.state.doc.child(0).childCount).toBe(2);
    expect(target.state.doc.child(0).child(0).childCount).toBe(1);
    // the heading
    const heading = target.state.doc.child(0).child(1).child(0);
    let headingPos = -1;
    target.state.doc.descendants((node, pos) => {
      if (node === heading) headingPos = pos;
    });
    target.commands.setTextSelection(headingPos + 1);
    press(target, 'Backspace');
    expect(target.state.doc.child(0).child(1).child(0).type.name).toBe('paragraph');
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(paragraph("A"))');
  });

  it('removes the layout when a selection of words takes in all of it', () => {
    const target = make({
      type: 'doc',
      content: [p('Above'), layout(column('A'), column('B')), p('Below')],
    });
    target.commands.setTextSelection({ from: at(target, 'A'), to: at(target, 'B', true) });
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(paragraph("Above"), paragraph("Below"))');
  });

  it('removes the columns a selection of words takes in whole, deleting the words in the others', () => {
    const target = make({
      type: 'doc',
      content: [layout(column('Alpha'), column('Beta'), column('Gamma'))],
    });
    target.commands.setTextSelection({ from: at(target, 'Alpha') + 2, to: at(target, 'Gamma') + 2 });
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe(
      'doc(columns(column(paragraph("Al")), column(paragraph("mma"))))',
    );
    expect(caret(target)).toEqual({ text: 'Al', offset: 2 });
  });

  it('leaves the layout alone when a selection of words only touches its columns', () => {
    const target = make({ type: 'doc', content: [layout(column('Alpha'), column('Beta'))] });
    target.commands.setTextSelection({ from: at(target, 'Alpha') + 2, to: at(target, 'Beta') + 2 });
    press(target, 'Backspace');
    expect(target.state.doc.child(0).type.name).toBe('columns');
    expect(target.state.doc.child(0).childCount).toBe(2);
  });

  it('deletes only the words when every word of one column is picked, keeping the column', () => {
    const target = make({ type: 'doc', content: [layout(column('Hello'), column('B'))] });
    // a double click on the only word of the column
    target.commands.setTextSelection({ from: at(target, 'Hello'), to: at(target, 'Hello', true) });
    press(target, 'Backspace');
    expect(target.state.doc.toString()).toBe('doc(columns(column(paragraph), column(paragraph("B"))))');
    const lines = make({ type: 'doc', content: [layout(column('A', 'A2'), column('B'))] });
    lines.commands.setTextSelection({ from: at(lines, 'A'), to: at(lines, 'A2', true) });
    press(lines, 'Delete');
    expect(lines.state.doc.toString()).toBe('doc(columns(column(paragraph), column(paragraph("B"))))');
  });

  it('removes the column of a block deleted from the block menu when it was the only one', async () => {
    const { removeBlocks } = await import('./ColumnGrip');
    const target = make({ type: 'doc', content: [layout(column('A'), column('B'), column('C'))] });
    const pos = at(target, 'B') - 1;
    const node = target.state.doc.nodeAt(pos)!;
    target.view.dispatch(removeBlocks(target.state.tr, pos, pos + node.nodeSize));
    expect(target.state.doc.toString()).toBe('doc(columns(column(paragraph("A")), column(paragraph("C"))))');
  });

  it('no longer writes the column count on the row, which went stale when a column was removed', () => {
    const target = make({ type: 'doc', content: [layout(column('A'), column('B'), column(''))] });
    target.commands.setTextSelection(at(target, ''));
    press(target, 'Backspace');
    const row = target.view.dom.querySelector('.columns') as HTMLElement;
    expect(row.querySelectorAll(':scope > .column')).toHaveLength(2);
    expect(row.getAttribute('style') ?? '').not.toContain('--columns');
  });
});

describe('resizing columns', () => {
  const column = (text: string, width?: number) => ({
    type: 'column',
    ...(width === undefined ? {} : { attrs: { width } }),
    content: [p(text)],
  });
  const layout = (...columns: unknown[]) => ({ type: 'columns', content: columns });
  const widths = (target: Editor) => {
    const found: unknown[] = [];
    target.state.doc.descendants((node) => {
      if (node.type.name === 'column') found.push(node.attrs.width);
    });
    return found;
  };
  const box = (left: number, right: number, top = 0, bottom = 100) =>
    ({ left, right, top, bottom, width: right - left, height: bottom - top, x: left, y: top }) as DOMRect;
  // happy-dom has no layout: two columns 300 pixels wide with a gap of 28 between them
  const layoutBoxes = () =>
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-column')) {
        const first = this.parentElement?.firstElementChild === this;
        return first ? box(0, 300) : box(328, 628);
      }
      if (this.hasAttribute('data-columns')) return box(0, 628);
      return box(0, 700, -50, 500);
    });
  const pointer = (type: string, clientX: number) =>
    new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY: 50 });

  it('shows a column its width and reads it back from html', () => {
    const target = make({ type: 'doc', content: [layout(column('A', 1.25), column('B'))] });
    const [first, second] = Array.from(target.view.dom.querySelectorAll<HTMLElement>('.column'));
    expect(first!.getAttribute('data-width')).toBe('1.25');
    expect(first!.style.getPropertyValue('--column-width')).toBe('1.25');
    expect(second!.hasAttribute('data-width')).toBe(false);
    target.commands.setContent(
      '<div data-columns><div data-column data-width="0.7"><p>A</p></div><div data-column><p>B</p></div></div>',
    );
    expect(widths(target)).toEqual([0.7, null]);
  });

  it('shares the room of the two columns beside the line and keeps the others', async () => {
    const { resizedShares } = await import('./ColumnResize');
    expect(resizedShares([1, 1], 0, [300, 300], 60)).toEqual([1.2, 0.8]);
    expect(resizedShares([1, 1, 1], 1, [200, 200, 200], -50)).toEqual([1, 0.75, 1.25]);
    // never narrower than 80 pixels
    const [left, right] = resizedShares([1, 1], 0, [300, 300], 1000);
    expect(left! / right!).toBeCloseTo(520 / 80);
  });

  it('keeps an even share as none, so a row dragged back to even writes the file as it was', async () => {
    const { setColumnShares } = await import('./ColumnResize');
    const target = make({ type: 'doc', content: [layout(column('A'), column('B'))] });
    target.view.dispatch(setColumnShares(target.state.tr, 0, [1.2, 0.8]));
    expect(widths(target)).toEqual([1.2, 0.8]);
    target.view.dispatch(setColumnShares(target.state.tr, 0, [1, 1]));
    expect(widths(target)).toEqual([null, null]);
    target.view.dispatch(setColumnShares(target.state.tr, 0, [1.5, 0.5]));
    target.view.dispatch(setColumnShares(target.state.tr, 0, null));
    expect(widths(target)).toEqual([null, null]);
  });

  it('resizes the columns by dragging the line between them, in one step that one undo takes back', () => {
    const target = make({ type: 'doc', content: [layout(column('A'), column('B'))] });
    const host = target.view.dom.parentElement!;
    const divider = host.querySelector<HTMLElement>('.column-divider')!;
    const row = target.view.dom.querySelector<HTMLElement>('.columns')!;
    const spy = layoutBoxes();
    row.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 314, clientY: 50 }));
    expect(divider.classList.contains('is-visible')).toBe(true);
    divider.dispatchEvent(pointer('pointerdown', 314));
    window.dispatchEvent(pointer('pointermove', 374));
    // the columns follow the line with nothing changed in the page yet
    const first = target.view.dom.querySelector<HTMLElement>('.column')!;
    expect(first.style.getPropertyValue('--column-preview')).toBe('1.2');
    expect(widths(target)).toEqual([null, null]);
    window.dispatchEvent(pointer('pointerup', 374));
    spy.mockRestore();
    expect(widths(target)).toEqual([1.2, 0.8]);
    expect(
      target.view.dom.querySelector<HTMLElement>('.column')!.style.getPropertyValue('--column-preview'),
    ).toBe('');
    target.commands.undo();
    expect(widths(target)).toEqual([null, null]);
  });

  it('leaves the columns as they were when escape is pressed during a drag', () => {
    const target = make({ type: 'doc', content: [layout(column('A', 1.5), column('B', 0.5))] });
    const host = target.view.dom.parentElement!;
    const divider = host.querySelector<HTMLElement>('.column-divider')!;
    const row = target.view.dom.querySelector<HTMLElement>('.columns')!;
    const spy = layoutBoxes();
    row.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 314, clientY: 50 }));
    divider.dispatchEvent(pointer('pointerdown', 314));
    window.dispatchEvent(pointer('pointermove', 250));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    window.dispatchEvent(pointer('pointerup', 250));
    spy.mockRestore();
    expect(widths(target)).toEqual([1.5, 0.5]);
    const first = target.view.dom.querySelector<HTMLElement>('.column')!;
    expect(first.style.getPropertyValue('--column-preview')).toBe('');
    expect(first.style.getPropertyValue('--column-width')).toBe('1.5');
  });

  it('makes the columns even again on a double click of the line', () => {
    const target = make({ type: 'doc', content: [layout(column('A', 1.5), column('B', 0.5))] });
    const host = target.view.dom.parentElement!;
    const divider = host.querySelector<HTMLElement>('.column-divider')!;
    const row = target.view.dom.querySelector<HTMLElement>('.columns')!;
    const spy = layoutBoxes();
    row.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 314, clientY: 50 }));
    divider.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 314, clientY: 50 }));
    spy.mockRestore();
    expect(widths(target)).toEqual([null, null]);
  });

  it('shows no line over a column or between columns stacked in a narrow pane', () => {
    const target = make({ type: 'doc', content: [layout(column('A'), column('B'))] });
    const divider = target.view.dom.parentElement!.querySelector<HTMLElement>('.column-divider')!;
    const row = target.view.dom.querySelector<HTMLElement>('.columns')!;
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.hasAttribute('data-column'))
        return this.parentElement?.firstElementChild === this ? box(0, 600, 0, 40) : box(0, 600, 40, 80);
      return box(0, 600, 0, 80);
    });
    row.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 300, clientY: 40 }));
    spy.mockRestore();
    expect(divider.classList.contains('is-visible')).toBe(false);
  });

  it('carries the width of a column along when it moves among the others', async () => {
    const { moveColumn } = await import('./ColumnGrip');
    const target = make({ type: 'doc', content: [layout(column('A', 1.5), column('B', 0.5))] });
    moveColumn(target.state, target.view.dispatch, 2, 1);
    expect(target.state.doc.child(0).child(0).textContent).toBe('B');
    expect(widths(target)).toEqual([0.5, 1.5]);
  });

  it('shows no line while words are picked across the columns with the button held', () => {
    const target = make({ type: 'doc', content: [layout(column('A'), column('B'))] });
    const divider = target.view.dom.parentElement!.querySelector<HTMLElement>('.column-divider')!;
    const row = target.view.dom.querySelector<HTMLElement>('.columns')!;
    const spy = layoutBoxes();
    row.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 314, clientY: 50, buttons: 1 }));
    expect(divider.classList.contains('is-visible')).toBe(false);
    row.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 314, clientY: 50 }));
    spy.mockRestore();
    expect(divider.classList.contains('is-visible')).toBe(true);
  });

  it('leaves no line behind when a drag is let go away from the page', () => {
    const target = make({ type: 'doc', content: [layout(column('A'), column('B'))] });
    const host = target.view.dom.parentElement!;
    const divider = host.querySelector<HTMLElement>('.column-divider')!;
    const row = target.view.dom.querySelector<HTMLElement>('.columns')!;
    const spy = layoutBoxes();
    row.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 314, clientY: 50 }));
    divider.dispatchEvent(pointer('pointerdown', 314));
    window.dispatchEvent(pointer('pointermove', 374));
    host.dispatchEvent(new MouseEvent('mouseleave'));
    // still shown while it is dragged
    expect(divider.classList.contains('is-visible')).toBe(true);
    window.dispatchEvent(pointer('pointerup', 900));
    spy.mockRestore();
    expect(widths(target)).toEqual([1.2, 0.8]);
    expect(divider.classList.contains('is-visible')).toBe(false);
  });
});

describe('a single newline in a markdown file', () => {
  it('shows as a line break and goes back as one newline', async () => {
    const { markdownToDoc } = await import('../../core/markdown/parse');
    const { docToMarkdown } = await import('../../core/markdown/serialize');
    const target = make(markdownToDoc('one\ntwo\n'));
    expect(json(target).content?.[0]?.content?.map((node) => node.type)).toEqual([
      'text',
      'softBreak',
      'text',
    ]);
    expect(target.getHTML()).toContain('<br data-soft-break');
    expect(docToMarkdown(json(target))).toBe('one\ntwo\n');
  });
});

describe('a button block', () => {
  it('puts the blocks of its insert steps in the order of the steps', async () => {
    const { blockInserter } = await import('./ButtonBlock');
    const source = 'label: Go\nsteps: []';
    const target = make({
      type: 'doc',
      content: [
        p('a'),
        { type: 'codeBlock', attrs: { language: 'button' }, content: [{ type: 'text', text: source }] },
        p('z'),
      ],
    });
    const insert = blockInserter(target, 3, source, () => null);
    insert('one', false);
    insert('two\n\nthree', false);
    insert('top', true);
    insert('four', false);
    const blocks = (json(target).content ?? []).map((node) =>
      node.type === 'codeBlock' ? 'button' : (node.content?.[0] as { text?: string } | undefined)?.text,
    );
    expect(blocks).toEqual(['a', 'top', 'button', 'one', 'two', 'three', 'four', 'z']);
  });
});
