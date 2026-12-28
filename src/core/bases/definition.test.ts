import { describe, expect, it } from 'vitest';
import { propertyId, readDefinition, readPropertyId, writtenId } from './definition';

describe('the yaml of a base', () => {
  it('names a property of the note with or without note in front', () => {
    expect(propertyId('author')).toBe('note.author');
    expect(propertyId('note.author')).toBe('note.author');
    expect(propertyId('formula.Size (kB)')).toBe('formula.Size (kB)');
    expect(readPropertyId('file.name')).toEqual({ source: 'file', name: 'name' });
    expect(readPropertyId('due.date')).toEqual({ source: 'note', name: 'due.date' });
    expect(['note.author', 'file.name', 'formula.x', 'note.file.name'].map(writtenId)).toEqual([
      'author',
      'file.name',
      'formula.x',
      'note.file.name',
    ]);
  });

  it('is read with everything a view can say', () => {
    const { views, formulas, names, summaries } = readDefinition(`
formulas:
  Size (kB): '(file.size / 1024).round(1)'
  one: 1
properties:
  status: { displayName: State }
  note.author: { displayName: By }
summaries:
  half: values.length / 2
views:
  - type: cards
    name: Shelf
    order: [file.name, status, note.status, 'formula.Size (kB)']
    sort:
      - property: status
        direction: desc
      - author
    groupBy: { property: status, direction: ASC }
    limit: 5
    image: note.cover
    imageFit: contain
    imageAspectRatio: 1.5
    cardSize: 2000
    summaries: { status: Filled, 'formula.Size (kB)': half }
    columnSize: { file.name: 200, note.status: 90, author: -1 }
    rowHeight: extra tall
  - type: map
    order: []
  - type: calendar
    image: note.cover
  - type: list
    markers: number
    separator: ' · '
    nestedProperties: true
`);
    expect(formulas).toEqual({ 'Size (kB)': '(file.size / 1024).round(1)', one: '1' });
    expect(names).toEqual({ 'note.status': 'State', 'note.author': 'By' });
    expect(summaries).toEqual({ half: 'values.length / 2' });
    expect(views[0]).toMatchObject({
      type: 'cards',
      name: 'Shelf',
      order: ['file.name', 'note.status', 'formula.Size (kB)'],
      sort: [
        { property: 'note.status', direction: 'DESC' },
        { property: 'note.author', direction: 'ASC' },
      ],
      groupBy: { property: 'note.status', direction: 'ASC' },
      groupOrder: null,
      limit: 5,
      image: 'note.cover',
      imageFit: 'contain',
      imageRatio: 1.5,
      cardSize: 600,
      summaries: { 'note.status': 'Filled', 'formula.Size (kB)': 'half' },
      widths: { 'file.name': 200, 'note.status': 90 },
      rowHeight: 'extra',
    });
    // views morrow doesn't have are shown as the closest one it has
    expect(views.map(({ asked, type, name }) => [asked, type, name])).toEqual([
      ['cards', 'cards', 'Shelf'],
      ['map', 'table', 'View 2'],
      ['calendar', 'cards', 'View 3'],
      ['list', 'list', 'View 4'],
    ]);
    expect(views[3]).toMatchObject({ markers: 'number', separator: ' · ', nested: true, order: null });
  });

  it('is a table of everything when it says nothing', () => {
    const { views, filters } = readDefinition('');
    expect(filters).toBeNull();
    expect(views.map(({ type, name }) => [type, name])).toEqual([['table', 'Table']]);
    expect(readDefinition('just words').views).toHaveLength(1);
  });
});
