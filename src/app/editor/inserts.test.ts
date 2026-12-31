// @vitest-environment happy-dom
import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createExtensions } from './extensions';
import { runSlashItem } from './SlashCommand';
import { insertTable, insertTask } from './inserts';
import type { DocNode } from '../../core/model';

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

const json = (target: Editor) => target.getJSON() as DocNode;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe('a new checklist', () => {
  it('goes after words without touching them, ready to type the first task', () => {
    const target = make({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Some words' }] }],
    });
    target.commands.setTextSelection(5);
    expect(insertTask(target)).toBeGreaterThan(0);
    const doc = json(target);
    expect(doc.content!.map((node) => node.type)).toEqual(['paragraph', 'taskList']);
    expect(doc.content![0]!.content![0]!.text).toBe('Some words');
    expect(doc.content![1]!.content![0]!.type).toBe('taskItem');
    expect(target.state.selection.$from.parent.type.name).toBe('paragraph');
    expect(target.state.selection.$from.parent.content.size).toBe(0);
  });

  it('takes the place of an empty line', () => {
    const target = make({ type: 'doc', content: [{ type: 'paragraph' }] });
    target.commands.setTextSelection(1);
    expect(insertTask(target)).toBe(0);
    expect(json(target).content!.map((node) => node.type)).toEqual(['taskList']);
    expect(target.state.selection.$from.parent.type.name).toBe('paragraph');
  });
});

describe('a new table', () => {
  it('takes the place of an empty line and starts with the cursor in its first header cell', () => {
    const target = make({ type: 'doc', content: [{ type: 'paragraph' }] });
    target.commands.setTextSelection(1);
    expect(insertTable(target)).toBe(0);
    const doc = json(target);
    expect(doc.content!.map((node) => node.type)).toEqual(['table']);
    const rows = doc.content![0]!.content!;
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.content!.length === 3)).toBe(true);
    expect(rows[0]!.content!.every((cell) => cell.type === 'tableHeader')).toBe(true);
    expect(target.state.selection.$from.parent.type.name).toBe('paragraph');
    expect(target.state.selection.$from.node(-1).type.name).toBe('tableHeader');
  });

  it('goes right after words without splitting the line', () => {
    const target = make({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Some words' }] }],
    });
    target.commands.setTextSelection(5);
    insertTable(target);
    const doc = json(target);
    expect(doc.content!.map((node) => node.type)).toEqual(['paragraph', 'table']);
    expect(doc.content![0]!.content![0]!.text).toBe('Some words');
  });

  it('comes from the slash menu in place of the command typed', () => {
    const target = make({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: '/tabla' }] }],
    });
    target.commands.setTextSelection({ from: 1, to: 7 });
    runSlashItem(target, { from: 1, to: 7 }, 'table', { createChild: () => null });
    const doc = json(target);
    expect(doc.content!.map((node) => node.type)).toEqual(['table']);
  });

  it('goes after a list that holds the named block', () => {
    const target = make({
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'item' }] }] },
          ],
        },
      ],
    });
    // the list item is the block the handle menu names
    insertTable(target, 1);
    const doc = json(target);
    expect(doc.content!.map((node) => node.type)).toEqual(['bulletList', 'table']);
    expect(target.state.selection.$from.parent.textContent).toBe('');
  });
});

describe('blocks started inside a table', () => {
  it('put a new table after the table instead of inside a cell', () => {
    const target = make({ type: 'doc', content: [{ type: 'paragraph' }] });
    target.commands.setTextSelection(1);
    insertTable(target);
    // the caret is now in the first header cell of the table
    expect(insertTable(target)).toBeGreaterThan(0);
    const doc = json(target);
    expect(doc.content!.map((node) => node.type)).toEqual(['table', 'table']);
    expect(doc.content![0]!.content![0]!.content![0]!.content!.map((node) => node.type)).toEqual(['paragraph']);
    expect(target.state.selection.$from.node(-1).type.name).toBe('tableHeader');
  });

  it('put a new checklist after the table instead of inside a cell', () => {
    const target = make({ type: 'doc', content: [{ type: 'paragraph' }] });
    target.commands.setTextSelection(1);
    insertTable(target);
    expect(insertTask(target)).toBeGreaterThan(0);
    const doc = json(target);
    expect(doc.content!.map((node) => node.type)).toEqual(['table', 'taskList']);
    expect(doc.content![0]!.content![0]!.content![0]!.content!.map((node) => node.type)).toEqual(['paragraph']);
  });
});
