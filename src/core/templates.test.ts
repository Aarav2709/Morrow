import { describe, expect, it } from 'vitest';
import { newPageMeta } from './model';
import type { PageMeta, WorkspaceState } from './model';
import { databaseTemplates, templateDatabaseName } from './templates';

const page = (fields: Partial<PageMeta> & Pick<PageMeta, 'id' | 'parentId'>) => newPageMeta(fields);
const state = (...pages: PageMeta[]): WorkspaceState => ({
  pages: Object.fromEntries(pages.map((item) => [item.id, item])),
  docs: {},
});

describe('database templates', () => {
  const container = page({ id: 't', parentId: null, kind: 'templates', title: 'Templates' });
  const shows = page({
    id: 'shows',
    parentId: null,
    kind: 'database',
    title: 'Shows',
    database: { properties: [], views: [] },
  });
  const episode = page({
    id: 'e',
    parentId: 't',
    title: 'Episode',
    extra: { templateFor: '[[Shows|the shows]]' },
  });
  const meeting = page({ id: 'm', parentId: 't', title: 'Meeting' });

  it('reads the database a template is for from its link', () => {
    expect(templateDatabaseName(episode)).toBe('Shows');
    expect(templateDatabaseName(meeting)).toBeNull();
  });

  it('offers a database only the templates made for it', () => {
    expect(
      databaseTemplates(state(container, shows, episode, meeting), 'shows').map((item) => item.id),
    ).toEqual(['e']);
  });
});
