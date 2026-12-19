import { describe, expect, it } from 'vitest';
import { THIS_PAGE, TODAY } from '../../../core/automations';
import type { Automation } from '../../../core/automations';
import { TITLE_PROP } from '../../../core/database';
import type { DatabaseDef } from '../../../core/model';
import {
  actionDraft,
  choicesFor,
  draftValue,
  EMPTY,
  FORMULA,
  fromDraft,
  newDraft,
  toDraft,
  TYPED,
  valueDraft,
} from './automationDraft';

const tasks: DatabaseDef = {
  properties: [
    {
      id: 'status',
      name: 'Status',
      type: 'select',
      options: [{ id: 'done', name: 'Done', color: 'green' }],
    },
    { id: 'due', name: 'Due', type: 'date', options: [] },
    { id: 'hours', name: 'Hours', type: 'number', options: [] },
    { id: 'tick', name: 'Done', type: 'checkbox', options: [] },
    { id: 'project', name: 'Project', type: 'relation', options: [], relation: 'projects' },
  ],
  views: [],
};
const projects: DatabaseDef = {
  properties: [
    { id: 'owner', name: 'Owner', type: 'relation', options: [], relation: 'tasks' },
    { id: 'count', name: 'Count', type: 'number', options: [] },
  ],
  views: [],
};
const databaseOf = (id: string) => ({ tasks, projects })[id] ?? null;
let next = 0;
const newId = () => `k${++next}`;
const prop = (id: string) => tasks.properties.find((item) => item.id === id);

describe('a value of an automation being made', () => {
  it('reads what was picked or typed as a value the property holds', () => {
    expect(draftValue(prop('hours'), valueDraft('k', 'hours', prop('hours')))).toEqual({ value: null });
    expect(draftValue(prop('hours'), { key: 'k', prop: 'hours', choice: TYPED, text: '2.5' })).toEqual({
      value: 2.5,
    });
    expect(draftValue(prop('hours'), { key: 'k', prop: 'hours', choice: TYPED, text: 'lots' })).toBeNull();
    expect(
      draftValue(prop('hours'), { key: 'k', prop: 'hours', choice: TYPED, text: '= prop("Due")' }),
    ).toEqual({ value: null, formula: 'prop("Due")' });
    expect(draftValue(prop('tick'), { key: 'k', prop: 'tick', choice: 'false', text: '' })).toEqual({
      value: false,
    });
    expect(draftValue(prop('due'), { key: 'k', prop: 'due', choice: FORMULA, text: '' })).toBeNull();
    expect(draftValue(prop('due'), { key: 'k', prop: 'due', choice: EMPTY, text: '' })).toEqual({
      value: null,
    });
  });

  it('offers the page that set it off only to a relation that can link it', () => {
    const owner = projects.properties[0]!;
    expect(choicesFor(owner, true, 'tasks')).toContain(THIS_PAGE);
    expect(choicesFor(prop('project'), true, 'tasks')).toEqual([EMPTY, FORMULA]);
    expect(valueDraft('k', 'project', prop('project'), undefined, 'tasks').choice).toBe(EMPTY);
  });

  it('opens a saved automation the way it was made, and saves it the same', () => {
    const automation: Automation = {
      id: 'a',
      trigger: { kind: 'value', prop: 'tick', value: true },
      actions: [
        { kind: 'set', values: { due: { value: TODAY }, hours: { value: 3 } } },
        {
          kind: 'add',
          database: 'projects',
          values: { [TITLE_PROP]: { value: null, formula: 'prop("Name")' }, owner: { value: THIS_PAGE } },
        },
        { kind: 'edit', database: 'projects', via: 'project', values: { count: { value: 1 } } },
      ],
    };
    const draft = toDraft(automation, tasks, databaseOf, newId);
    expect(draft.value).toBe('true');
    expect(fromDraft(draft, tasks, databaseOf)).toEqual(automation);
  });

  it('is not saved until each action has what it needs', () => {
    const draft = newDraft(newId);
    expect(fromDraft(draft, tasks, databaseOf)).toBeNull();
    const withValue = {
      ...draft,
      actions: [{ ...draft.actions[0]!, values: [valueDraft('v', 'status', prop('status'))] }],
    };
    expect(fromDraft(withValue, tasks, databaseOf)).toEqual({
      id: draft.id,
      trigger: { kind: 'added' },
      actions: [{ kind: 'set', values: { status: { value: 'done' } } }],
    });
    const edit = { ...draft, actions: [actionDraft(newId, 'edit', 'projects')] };
    expect(fromDraft(edit, tasks, databaseOf)).toBeNull();
    const gone = { ...draft, actions: [actionDraft(newId, 'add', 'missing')] };
    expect(fromDraft(gone, tasks, databaseOf)).toBeNull();
  });
});
