import { describe, expect, it } from 'vitest';
import { formatRepeat, nextOccurrence, parseRepeat, stepDate } from './repeat';
import type { DocNode } from './model';

describe('repeating dates', () => {
  it('read and write the words obsidian tasks uses', () => {
    for (const text of [
      'every day',
      'every 2 weeks',
      'every weekday',
      'every month when done',
      'every year until 2027-01-01',
      'every week for 3 times',
    ])
      expect(formatRepeat(parseRepeat(text)!.rule)).toBe(text);
    expect(parseRepeat('every fortnight')).toBeNull();
    expect(parseRepeat('every 3 days and more')!.length).toBe('every 3 days'.length);
  });

  it('step to the next day the rule falls on', () => {
    const friday = new Date(2026, 10, 20);
    expect(stepDate(friday, { every: 1, unit: 'weekday' }).getDate()).toBe(23);
    // the 31st of a short month falls on its last day
    expect(stepDate(new Date(2026, 0, 31), { every: 1, unit: 'month' }).getDate()).toBe(28);
  });

  it('come round again after being done, until the rule runs out', () => {
    const rule = parseRepeat('every week for 2 times')!.rule;
    const next = nextOccurrence('2026-11-20', rule, new Date(2026, 10, 20), '2026-11-21')!;
    expect(next).toEqual({
      date: '2026-11-27',
      end: '2026-11-28',
      rule: { every: 1, unit: 'week', count: 1 },
    });
    expect(nextOccurrence(next.date, next.rule, new Date(2026, 10, 27))).toBeNull();
    expect(
      nextOccurrence('2026-11-20', parseRepeat('every day until 2026-11-20')!.rule, new Date(2026, 10, 20)),
    ).toBeNull();
    // done late it still comes next in the future, done when done counts from today
    expect(nextOccurrence('2026-11-01', { every: 1, unit: 'week' }, new Date(2026, 10, 20))!.date).toBe(
      '2026-11-22',
    );
    expect(
      nextOccurrence('2026-11-01', { every: 3, unit: 'day', whenDone: true }, new Date(2026, 10, 20))!.date,
    ).toBe('2026-11-23');
  });
});

describe('a repeating task ticked off', () => {
  it('comes round again just above it, with its date moved on', async () => {
    const { markdownToDoc } = await import('./markdown/parse');
    const { docToMarkdown } = await import('./markdown/serialize');
    const { setTaskChecked } = await import('./tasks');
    const doc = markdownToDoc('- [ ] Water plants [[2026-11-20]] 🔁 every 3 days\n- [ ] Other\n');
    const next = setTaskChecked(doc, 0, true, new Date(2026, 10, 20))!;
    expect(docToMarkdown(next)).toBe(
      '- [ ] Water plants [[2026-11-23]] 🔁 every 3 days\n- [x] Water plants [[2026-11-20]] 🔁 every 3 days\n- [ ] Other\n',
    );
    // a task that doesn't repeat is only ticked
    expect(docToMarkdown(setTaskChecked(doc, 1, true)!)).toContain('- [x] Other');
  });
});

describe('a task changed from its details', () => {
  it('keeps its words and formatting when only its date changes, and takes new words when they change', async () => {
    const { markdownToDoc } = await import('./markdown/parse');
    const { docToMarkdown } = await import('./markdown/serialize');
    const { updateTask } = await import('./tasks');
    const doc = markdownToDoc('- [ ] Call **Ana** [[2026-11-20]]\n');
    const moved = updateTask(
      doc,
      0,
      {
        text: 'Call Ana',
        date: '2026-11-21',
        time: '10:00',
        end: null,
        endTime: null,
        repeat: 'every month',
      },
      'Call Ana',
    )!;
    expect(docToMarkdown(moved)).toBe('- [ ] Call **Ana** [[2026-11-21]] 10:00 🔁 every month\n');
    const renamed = updateTask(
      doc,
      0,
      { text: 'Call Bo', date: '2026-11-20', time: null, end: '2026-11-22', endTime: null, repeat: null },
      'Call Ana',
    )!;
    expect(docToMarkdown(renamed)).toBe('- [ ] Call Bo [[2026-11-20]] → [[2026-11-22]]\n');
  });
});

describe('a synced block edited where it is shown', () => {
  it('is written back into its page, keeping its id', async () => {
    const { markdownToDoc } = await import('./markdown/parse');
    const { docToMarkdown } = await import('./markdown/serialize');
    const { anchorSlice, replaceAnchorSlice } = await import('./anchors');
    const page = markdownToDoc('Intro\n\nShared words ^abc123\n\n## Part\n\nOne\n\n## Next\n\nTwo\n');
    const edited = { type: 'paragraph', content: [{ type: 'text', text: 'Shared and changed' }] };
    expect(docToMarkdown(replaceAnchorSlice(page, '^abc123', [edited])!)).toContain(
      'Shared and changed ^abc123',
    );
    const part = anchorSlice(page, 'Part')!;
    const more = [...part.content!, { type: 'paragraph', content: [{ type: 'text', text: 'Added' }] }];
    expect(docToMarkdown(replaceAnchorSlice(page, 'Part', more)!)).toContain(
      '## Part\n\nOne\n\nAdded\n\n## Next',
    );
    expect(replaceAnchorSlice(page, '^gone', [edited])).toBeNull();
  });
});

describe('task notes', () => {
  const item = (...content: DocNode[]): DocNode => ({ type: 'taskItem', attrs: { checked: false }, content });
  const para = (words: string): DocNode => ({ type: 'paragraph', content: [{ type: 'text', text: words }] });
  const page = (): DocNode => ({
    type: 'doc',
    content: [
      {
        type: 'taskList',
        content: [
          item(para('Buy paint'), para('The blue one'), {
            type: 'taskList',
            content: [item(para('Brushes'))],
          }),
          item(para('Call Sam')),
        ],
      },
    ],
  });

  it('are the lines written under the task', async () => {
    const { tasksInDoc } = await import('./tasks');
    const tasks = tasksInDoc('p', page());
    expect(tasks.map((task) => [task.text, task.notes])).toEqual([
      ['Buy paint', 'The blue one'],
      ['Brushes', ''],
      ['Call Sam', ''],
    ]);
  });

  it('are written again from the task details, keeping the tasks inside it', async () => {
    const { tasksInDoc, updateTask } = await import('./tasks');
    const base = { date: null, time: null, end: null, endTime: null, repeat: null };
    const changed = updateTask(
      page(),
      0,
      { ...base, text: 'Buy paint', notes: 'Matte\nTwo tins' },
      'Buy paint',
    )!;
    expect(tasksInDoc('p', changed).map((task) => [task.text, task.notes])).toEqual([
      ['Buy paint', 'Matte\nTwo tins'],
      ['Brushes', ''],
      ['Call Sam', ''],
    ]);
    const added = updateTask(page(), 2, { ...base, text: 'Call Sam', notes: 'About Friday' }, 'Call Sam')!;
    expect(tasksInDoc('p', added)[2]!.notes).toBe('About Friday');
  });
});

describe('repeat rules that pick their days', () => {
  const next = (from: string, text: string) => {
    const [y, m, d] = from.split('-').map(Number);
    const step = stepDate(new Date(y!, m! - 1, d!), parseRepeat(text)!.rule);
    return `${step.getFullYear()}-${String(step.getMonth() + 1).padStart(2, '0')}-${String(step.getDate()).padStart(2, '0')}`;
  };

  it('read and write their words', () => {
    for (const text of [
      'every week on Monday, Thursday',
      'every 2 weeks on Tuesday',
      'every month on the 1st, 15th, last',
      'every month on the second Tuesday',
      'every month on the last weekday',
      'every 3 months on the first weekend day',
      'every year in March, September',
      'every year in November on the fourth Thursday',
      'every 2 days skipping weekends',
      'every month skipping weekends when done',
    ])
      expect(formatRepeat(parseRepeat(text)!.rule)).toBe(text);
    expect(parseRepeat('every week on mon and thu')!.rule.weekdays).toEqual([1, 4]);
    expect(parseRepeat('every month on the last')!.rule.monthDays).toEqual([-1]);
    // words after the rule that aren't part of it stay out of it
    expect(parseRepeat('every day on the table')!.length).toBe('every day'.length);
  });

  it('step to the next day they pick', () => {
    // 2026-11-16 is a monday
    expect(next('2026-11-16', 'every week on Monday, Thursday')).toBe('2026-11-19');
    expect(next('2026-11-19', 'every week on Monday, Thursday')).toBe('2026-11-23');
    expect(next('2026-11-19', 'every 2 weeks on Monday, Thursday')).toBe('2026-11-30');
    expect(next('2026-11-15', 'every month on the 1st, 15th, last')).toBe('2026-11-30');
    expect(next('2026-11-30', 'every month on the 1st, 15th, last')).toBe('2026-12-01');
    // a month without a 31st skips it
    expect(next('2026-03-31', 'every month on the 31st')).toBe('2026-05-31');
    expect(next('2026-11-10', 'every month on the second Tuesday')).toBe('2026-12-08');
    expect(next('2026-11-30', 'every month on the last weekday')).toBe('2026-12-31');
    expect(next('2026-11-01', 'every month on the first weekend day')).toBe('2026-12-05');
    expect(next('2026-11-26', 'every year in November on the fourth Thursday')).toBe('2027-11-25');
    expect(next('2026-03-10', 'every year in March, September')).toBe('2026-09-10');
    // 2026-11-20 is a friday, two days on is the sunday, which moves to the monday
    expect(next('2026-11-20', 'every 2 days skipping weekends')).toBe('2026-11-23');
  });
});
