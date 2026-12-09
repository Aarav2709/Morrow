import { describe, expect, it } from 'vitest';
import { automationValues, normalizeAutomations, TODAY } from './automations';
import type { DatabaseDef } from './model';

const database: DatabaseDef = {
  properties: [
    { id: 'status', name: 'Status', type: 'select', options: [{ id: 'done', name: 'Done', color: 'green' }] },
    { id: 'finished', name: 'Finished on', type: 'date', options: [] },
    { id: 'tick', name: 'Archived', type: 'checkbox', options: [] },
    { id: 'note', name: 'Note', type: 'text', options: [] },
  ],
  views: [],
  automations: [
    { id: 'a', when: { prop: 'status', value: 'done' }, then: { prop: 'finished', value: TODAY } },
    { id: 'b', when: { prop: 'tick', value: true }, then: { prop: 'note', value: 'Put away' } },
  ],
};

describe('database automations', () => {
  it('set a property when another comes to have the value watched for', () => {
    expect(automationValues(database, {}, { status: 'done' }, '2026-11-20')).toEqual({
      finished: '2026-11-20',
    });
    expect(automationValues(database, { tick: false }, { tick: true }, '2026-11-20')).toEqual({
      note: 'Put away',
    });
  });

  it('stay quiet when the value was already there, so later edits keep what was set', () => {
    expect(
      automationValues(database, { status: 'done' }, { status: 'done', note: 'x' }, '2026-11-21'),
    ).toEqual({});
  });

  it('are read back from a file, broken ones left out', () => {
    expect(
      normalizeAutomations([
        { id: 'a', when: { prop: 'status', value: 'done' }, then: { prop: 'finished', value: 'today' } },
        { id: 'b', when: { prop: 'status' } },
        'nonsense',
      ]),
    ).toHaveLength(1);
  });
});

describe('automations with a formula', () => {
  const costs: DatabaseDef = {
    properties: [
      {
        id: 'status',
        name: 'Status',
        type: 'select',
        options: [{ id: 'done', name: 'Done', color: 'green' }],
      },
      { id: 'pay', name: 'Pay', type: 'number', options: [] },
      { id: 'due', name: 'Due', type: 'date', options: [] },
    ],
    views: [],
    automations: [
      { id: 'a', when: { prop: 'status', value: 'done' }, then: { prop: 'pay', value: null, formula: 'x' } },
      { id: 'b', when: { prop: 'status', value: 'done' }, then: { prop: 'due', value: null, formula: 'y' } },
    ],
  };

  it('set the value a formula works out, as the kind the property holds', () => {
    const compute = (formula: string) => (formula === 'x' ? '30' : '2026-12-20T00:00');
    expect(automationValues(costs, {}, { status: 'done' }, '2026-12-13', compute)).toEqual({
      pay: 30,
      due: '2026-12-20',
    });
  });

  it('leave a property alone when the formula gives something it cannot hold', () => {
    expect(automationValues(costs, {}, { status: 'done' }, '2026-12-13', () => 'soon')).toEqual({});
  });

  it('keep the formula when read back', () => {
    const [read] = normalizeAutomations([
      {
        id: 'a',
        when: { prop: 'status', value: 'done' },
        then: { prop: 'pay', value: 5, formula: 'prop("Hours") * 10' },
      },
    ]);
    expect(read!.then).toEqual({ prop: 'pay', value: null, formula: 'prop("Hours") * 10' });
  });
});
