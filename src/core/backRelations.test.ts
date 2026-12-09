import { describe, expect, it } from 'vitest';
import { backRelationUpdates, fillBackRelation } from './backRelations';
import { newPageMeta } from './model';
import type { PageMeta, PropValue, WorkspaceState } from './model';

const projects = newPageMeta({
  id: 'projects',
  parentId: null,
  title: 'Projects',
  kind: 'database',
  database: {
    properties: [
      {
        id: 'clients',
        name: 'Clients',
        type: 'relation',
        options: [],
        relation: 'clients',
        backProp: 'projects',
      },
    ],
    views: [],
  },
});
const clients = newPageMeta({
  id: 'clients',
  parentId: null,
  title: 'Clients',
  kind: 'database',
  database: {
    properties: [
      {
        id: 'projects',
        name: 'Projects',
        type: 'relation',
        options: [],
        relation: 'projects',
        backProp: 'clients',
      },
    ],
    views: [],
  },
});
const row = (id: string, parentId: string, title: string, properties: Record<string, PropValue> = {}) =>
  newPageMeta({ id, parentId, title, properties });
const state = (...rows: PageMeta[]): WorkspaceState => ({
  pages: Object.fromEntries([projects, clients, ...rows].map((page) => [page.id, page])),
  docs: {},
});

describe('two-way relations', () => {
  it('links the other side when a row is linked, and unlinks it when the link is taken off', () => {
    const acme = row('acme', 'clients', 'Acme', { projects: ['Film'] });
    const globex = row('globex', 'clients', 'Globex');
    const before = state(row('film', 'projects', 'Film', { clients: ['Acme'] }), acme, globex);
    const after = state(row('film', 'projects', 'Film', { clients: ['Globex'] }), acme, globex);
    expect(backRelationUpdates(before, after, ['film'])).toEqual(
      expect.arrayContaining([
        { id: 'globex', values: { projects: ['Film'] } },
        { id: 'acme', values: { projects: null } },
      ]),
    );
  });

  it('changes nothing when the other side already says so, or the links stayed the same', () => {
    const acme = row('acme', 'clients', 'Acme', { projects: ['film'] });
    const before = state(row('film', 'projects', 'Film'), acme);
    const after = state(row('film', 'projects', 'Film', { clients: ['acme'] }), acme);
    expect(backRelationUpdates(before, after, ['film'])).toEqual([]);
    expect(backRelationUpdates(after, after, ['film'])).toEqual([]);
  });

  it('fills the other side with the links rows already have when a relation becomes two-way', () => {
    const current = state(
      row('film', 'projects', 'Film', { clients: ['Acme'] }),
      row('ad', 'projects', 'Ad', { clients: ['Acme', 'Globex'] }),
      row('acme', 'clients', 'Acme', { projects: ['Film'] }),
      row('globex', 'clients', 'Globex'),
    );
    expect(
      fillBackRelation(current, 'projects', projects.database!.properties[0]!, 'clients', 'projects'),
    ).toEqual([
      { id: 'acme', values: { projects: ['Film', 'Ad'] } },
      { id: 'globex', values: { projects: ['Ad'] } },
    ]);
  });
});
