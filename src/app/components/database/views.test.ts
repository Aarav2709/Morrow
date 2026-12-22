import { describe, expect, it } from 'vitest';
import { formFields, formValues, invalidAnswer } from './FormView';
import { rowSpan, shiftSpan } from './TimelineView';

const row = (properties: Record<string, unknown>) => ({ id: 'r', title: 'Row', properties }) as never;

describe('a timeline', () => {
  it('places a row from its start to its end, one day without an end', () => {
    const span = rowSpan(row({ s: '2026-11-02', e: '2026-11-05' }), 's', 'e')!;
    expect([span.start.getDate(), span.end.getDate()]).toEqual([2, 5]);
    expect(rowSpan(row({ s: '2026-11-02' }), 's', 'e')!.end.getDate()).toBe(2);
    // an end before the start is taken as the start
    expect(rowSpan(row({ s: '2026-11-09', e: '2026-11-05' }), 's', 'e')!.end.getDate()).toBe(9);
    expect(rowSpan(row({}), 's', 'e')).toBeNull();
  });

  it('moves a bar whole, or stretches one end without passing the other', () => {
    const span = { start: new Date(2026, 10, 2), end: new Date(2026, 10, 5) };
    const moved = shiftSpan(span, 'move', 3);
    expect([moved.start.getDate(), moved.end.getDate()]).toEqual([5, 8]);
    expect(shiftSpan(span, 'end', -10).end.getDate()).toBe(2);
    expect(shiftSpan(span, 'start', 10).start.getDate()).toBe(5);
  });
});

describe('a form', () => {
  it('asks for every property but formulas and turns the answers into values', () => {
    const database = {
      properties: [
        { id: 'n', name: 'Count', type: 'number' as const, options: [] },
        { id: 'r', name: 'People', type: 'relation' as const, options: [] },
        { id: 'f', name: 'Total', type: 'formula' as const, options: [], formula: '1' },
        { id: 't', name: 'Notes', type: 'text' as const, options: [] },
      ],
      views: [],
    };
    const fields = formFields(database, []);
    expect(fields.map((prop) => prop.id)).toEqual(['n', 'r', 't']);
    expect(formValues(fields, { n: '3', r: 'Ana, Bo', t: '' })).toEqual({ n: 3, r: ['Ana', 'Bo'] });
    const one = fields.map((prop) => (prop.id === 'r' ? { ...prop, limit: 1 as const } : prop));
    expect(formValues(one, { r: 'Ana, Bo' })).toEqual({ r: ['Bo'] });
  });

  it('is not sent with an email address or a phone number that would reach no one', () => {
    const fields = [
      { id: 'e', name: 'Email', type: 'email' as const, options: [] },
      { id: 'p', name: 'Phone', type: 'phone' as const, options: [] },
      { id: 't', name: 'Notes', type: 'text' as const, options: [] },
    ];
    expect(invalidAnswer(fields, { e: 'ada@example', p: '+44 20 7946 0000' })?.id).toBe('e');
    expect(invalidAnswer(fields, { e: 'ada@example.com', p: 'soon' })?.id).toBe('p');
    // empty answers and other types are fine
    expect(invalidAnswer(fields, { t: 'anything' })).toBeNull();
    expect(formValues(fields, { e: ' ada@example.com ', p: '  ', t: 'hi' })).toEqual({
      e: 'ada@example.com',
      t: 'hi',
    });
  });

  it('takes a place as one line of text, its point kept', () => {
    const fields = [{ id: 'w', name: 'Where', type: 'place' as const, options: [] }];
    expect(formValues(fields, { w: '  Rua Augusta 10,\n Lisboa ' })).toEqual({ w: 'Rua Augusta 10, Lisboa' });
    expect(formValues(fields, { w: 'Home (geo:51.5,-0.12)' })).toEqual({ w: 'Home (geo:51.5,-0.12)' });
    expect(formValues(fields, { w: '   ' })).toEqual({});
  });
});
