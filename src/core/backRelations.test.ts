import { describe, expect, it } from 'vitest';
import {
  backPropDef,
  backRelationUpdates,
  fillBackRelation,
  limitRelation,
  renamedRelationUpdates,
} from './backRelations';
import { newPageMeta } from './model';
import type { PageMeta, PropDef, PropValue, WorkspaceState } from './model';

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

  it('swaps the old page for the new one on a side that holds one page, and unlinks the page let go of', () => {
    const oneClient = {
      ...clients,
      database: {
        ...clients.database!,
        properties: [{ ...clients.database!.properties[0]!, limit: 1 as const }],
      },
    };
    const pages = (...rows: PageMeta[]): WorkspaceState => ({
      pages: Object.fromEntries([projects, oneClient, ...rows].map((page) => [page.id, page])),
      docs: {},
    });
    const acme = row('acme', 'clients', 'Acme', { projects: ['Film'] });
    const film = row('film', 'projects', 'Film', { clients: ['Acme'] });
    const before = pages(film, acme, row('ad', 'projects', 'Ad'));
    const after = pages(film, acme, row('ad', 'projects', 'Ad', { clients: ['Acme'] }));
    expect(backRelationUpdates(before, after, ['ad'])).toEqual(
      expect.arrayContaining([
        { id: 'acme', values: { projects: ['Ad'] } },
        { id: 'film', values: { clients: null } },
      ]),
    );
  });

  it('keeps a self relation with a separate property on the way back in step, like next and previous', () => {
    const next: PropDef = {
      id: 'next',
      name: 'Next',
      type: 'relation',
      options: [],
      relation: 'tasks',
      backProp: 'prev',
    };
    const prev = backPropDef({ properties: [next], views: [] }, 'tasks', next, 'Next', 'prev');
    expect(prev).toEqual({
      id: 'prev',
      name: 'Next 2',
      type: 'relation',
      options: [],
      relation: 'tasks',
      backProp: 'next',
    });
    const tasks = newPageMeta({
      id: 'tasks',
      parentId: null,
      title: 'Tasks',
      kind: 'database',
      database: { properties: [next, { ...prev, name: 'Previous' }], views: [] },
    });
    const pages = (...rows: PageMeta[]): WorkspaceState => ({
      pages: Object.fromEntries([tasks, ...rows].map((page) => [page.id, page])),
      docs: {},
    });
    const plan = row('plan', 'tasks', 'Plan');
    const before = pages(row('draft', 'tasks', 'Draft'), plan);
    const after = pages(row('draft', 'tasks', 'Draft', { next: ['Plan'] }), plan);
    expect(backRelationUpdates(before, after, ['draft'])).toEqual([
      { id: 'plan', values: { prev: ['Draft'] } },
    ]);
    expect(fillBackRelation(after, 'tasks', next, 'tasks', 'prev')).toEqual([
      { id: 'plan', values: { prev: ['Draft'] } },
    ]);
  });

  it('keeps the newest page when a relation that holds one is given more', () => {
    const prop: PropDef = { id: 'r', name: 'Owner', type: 'relation', options: [], limit: 1 };
    expect(limitRelation(prop, ['Ann', 'Bo'])).toEqual(['Bo']);
    expect(limitRelation(prop, ['Ann'])).toEqual(['Ann']);
    expect(limitRelation({ ...prop, limit: undefined }, ['Ann', 'Bo'])).toEqual(['Ann', 'Bo']);
  });

  it('follows a renamed row in the relations that name it, unless another page has the old name', () => {
    const film = row('film', 'projects', 'Movie', { clients: ['Acme'] });
    const acme = row('acme', 'clients', 'Acme', { projects: ['film', 'Ad'] });
    const current = state(film, acme, row('ad', 'projects', 'Ad'));
    expect(renamedRelationUpdates(current, [{ id: 'film', from: 'Film' }])).toEqual([
      { id: 'acme', values: { projects: ['Movie', 'Ad'] } },
    ]);
    const twin = row('film2', 'projects', 'Film');
    expect(renamedRelationUpdates(state(film, acme, twin), [{ id: 'film', from: 'Film' }])).toEqual([]);
    expect(renamedRelationUpdates(current, [{ id: 'film', from: 'Movie' }])).toEqual([]);
  });

  it('follows a row first named after it was linked while it had no title', () => {
    const film = row('film', 'projects', 'Movie');
    const acme = row('acme', 'clients', 'Acme', { projects: ['Untitled'] });
    expect(renamedRelationUpdates(state(film, acme), [{ id: 'film', from: '' }])).toEqual([
      { id: 'acme', values: { projects: ['Movie'] } },
    ]);
    // another row still without a title could be the one linked
    const blank = row('blank', 'projects', '');
    expect(renamedRelationUpdates(state(film, acme, blank), [{ id: 'film', from: '' }])).toEqual([]);
  });
});
