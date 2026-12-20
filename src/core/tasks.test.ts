import { describe, expect, it } from 'vitest';
import { markdownToDoc } from './markdown/parse';
import { docToMarkdown } from './markdown/serialize';
import { removeTask, tasksInDoc, updateTask } from './tasks';

const without = (text: string, name: string) => {
  const doc = markdownToDoc(text);
  const task = tasksInDoc('p', doc).find((item) => item.text === name)!;
  const removed = removeTask(doc, task.index)!;
  expect(removed.task.type).toBe('taskItem');
  return docToMarkdown(removed.doc);
};

describe('a task with a start and an end time', () => {
  it('keeps both when it ends the day it starts', () => {
    const change = { text: 'Call', date: '2026-12-22', time: '09:00', end: '2026-12-22', endTime: '10:30' };
    const doc = updateTask(markdownToDoc('- [ ] Call\n'), 0, { ...change, repeat: null }, 'Call')!;
    const text = docToMarkdown(doc);
    expect(text).toBe('- [ ] Call [[2026-12-22]] 09:00 → [[2026-12-22]] 10:30\n');
    expect(tasksInDoc('p', markdownToDoc(text))[0]).toMatchObject(change);
  });
});

describe('a task taken out of its page', () => {
  it('leaves the others and the rest of the page as they were', () => {
    const text = 'Plan\n\n- [ ] One\n  - [x] Under one\n- [ ] Two\n- [x] Three\n';
    expect(without(text, 'Two')).toBe('Plan\n\n- [ ] One\n  - [x] Under one\n- [x] Three\n');
    expect(without(text, 'Under one')).toBe('Plan\n\n- [ ] One\n- [ ] Two\n- [x] Three\n');
    expect(without(text, 'One')).toBe('Plan\n\n- [ ] Two\n- [x] Three\n');
  });

  it('takes its list along when it was the only one in it', () => {
    expect(without('Plan\n\n- [ ] One\n\nEnd\n', 'One')).toBe('Plan\n\nEnd\n');
    expect(removeTask(markdownToDoc('- [ ] One\n'), 0)!.doc.content).toMatchObject([{ type: 'paragraph' }]);
    expect(removeTask(markdownToDoc('- [ ] One\n'), 1)).toBeNull();
  });
});
