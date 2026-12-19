import { describe, expect, it } from 'vitest';
import type { ButtonDef } from '../../../core/buttons';
import { TITLE_PROP } from '../../../core/database';
import type { DatabaseDef } from '../../../core/model';
import { fromButtonDraft, stepDraft, toButtonDraft } from './buttonDraft';

const tasks: DatabaseDef = {
  properties: [
    { id: 'hours', name: 'Hours', type: 'number', options: [] },
    { id: 'note', name: 'Note', type: 'text', options: [] },
  ],
  views: [],
};
const databaseOf = (id: string) => (id === 'tasks' ? tasks : null);

describe('a button being changed', () => {
  it('gives back the button it was opened with', () => {
    let next = 0;
    const newId = () => `k${++next}`;
    const button: ButtonDef = {
      label: 'Log it',
      icon: '📝',
      color: 'green',
      steps: [
        { kind: 'variable', name: 'Twice', formula: 'prop("Hours") * 2' },
        { kind: 'set', values: { hours: { value: null, formula: 'prop("Twice")' } } },
        { kind: 'add', database: 'tasks', values: { [TITLE_PROP]: { value: '{{title}} again' } } },
        { kind: 'insert', markdown: '- {{today}}', above: true },
        { kind: 'open', page: '@added' },
        { kind: 'url', url: 'https://example.com' },
        { kind: 'confirm', message: '' },
        { kind: 'notify', message: 'Done' },
        { kind: 'webhook', url: 'https://hooks.example.com', body: 'hi' },
      ],
    };
    expect(fromButtonDraft(toButtonDraft(button, tasks, databaseOf, newId), tasks, databaseOf)).toEqual(
      button,
    );
  });

  it('is not a button while a step is still missing a part', () => {
    const draft = toButtonDraft(undefined, tasks, databaseOf, () => 'k');
    expect(fromButtonDraft(draft, tasks, databaseOf)).toEqual({ label: '', steps: [] });
    for (const kind of ['webhook', 'url', 'notify', 'variable', 'insert', 'open', 'set', 'add'] as const) {
      const step = stepDraft(() => 'k', kind, '');
      expect(fromButtonDraft({ ...draft, steps: [step] }, tasks, databaseOf)).toBeNull();
    }
    const webhook = { ...stepDraft(() => 'k', 'webhook', ''), url: 'ftp://example.com' };
    expect(fromButtonDraft({ ...draft, steps: [webhook] }, tasks, databaseOf)).toBeNull();
    // the website a webhook goes to is written out, a placeholder can not choose it
    const hidden = { ...webhook, url: 'https://{{Note}}/hook' };
    expect(fromButtonDraft({ ...draft, steps: [hidden] }, tasks, databaseOf)).toBeNull();
  });
});
