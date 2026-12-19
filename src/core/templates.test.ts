import { describe, expect, it } from 'vitest';
import { newPageMeta } from './model';
import type { DatabaseDef, PageMeta, WorkspaceState } from './model';
import {
  databaseTemplates,
  defaultTemplate,
  fillExtra,
  renamedTemplateLinks,
  rowFromTemplate,
  templateDatabase,
  templateDatabaseName,
  templateExtra,
} from './templates';
import { composeFrontmatter, managedFrontmatter, readPageText, renderPageText } from './vault/pageFile';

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

describe('templates kept for a database', () => {
  const tasks: DatabaseDef = {
    properties: [
      {
        id: 'status',
        name: 'Status',
        type: 'select',
        options: [{ id: 'todo', name: 'To do', color: 'gray' }],
      },
      { id: 'due', name: 'Due', type: 'date', options: [] },
      { id: 'done', name: 'Done', type: 'checkbox', options: [] },
      { id: 'sum', name: 'Sum', type: 'formula', options: [], formula: '1' },
    ],
    views: [],
  };
  const container = page({ id: 't', parentId: null, kind: 'templates', title: 'Templates' });
  const work = page({ id: 'work', parentId: null, title: 'Work' });
  const home = page({ id: 'home', parentId: null, title: 'Home' });
  const workTasks = page({ id: 'wt', parentId: 'work', kind: 'database', title: 'Tasks', database: tasks });
  const homeTasks = page({ id: 'ht', parentId: 'home', kind: 'database', title: 'Tasks', database: tasks });
  const standup = page({
    id: 's',
    parentId: 't',
    title: 'Standup',
    extra: { templateFor: '[[Home/Tasks]]', repeat: 'weekly', 'repeat-on': ['monday'], Mood: 'fine' },
  });
  const old = page({ id: 'o', parentId: 't', title: 'Old', extra: { templateFor: '[[Tasks]]' } });
  const workspace = state(container, work, home, workTasks, homeTasks, standup, old);

  it('finds the database by its path, and by its name for templates written before paths', () => {
    expect(templateDatabase(workspace, standup)).toBe('ht');
    expect(templateDatabase(workspace, old)).toBe('wt');
    expect(databaseTemplates(workspace, 'ht').map((item) => item.id)).toEqual(['s']);
    expect(databaseTemplates(workspace, 'wt').map((item) => item.id)).toEqual(['o']);
    // a template is found again after its database is renamed, by the new path it is given
    const renamed = state(
      container,
      work,
      home,
      workTasks,
      { ...homeTasks, title: 'Chores' },
      { ...standup, extra: { ...standup.extra, templateFor: '[[Home/Chores]]' } },
    );
    expect(databaseTemplates(renamed, 'ht').map((item) => item.id)).toEqual(['s']);
  });

  it('writes the new name into the links of templates whose database, or a page above it, is renamed', () => {
    const into = page({
      id: 'i',
      parentId: 't',
      title: 'Into',
      extra: { TemplateFor: '[[Home/Tasks]]', 'repeat-into': '[[Home/Tasks]]', repeat: 'daily' },
    });
    const renamed = state(
      container,
      work,
      home,
      workTasks,
      { ...homeTasks, title: 'Chores' },
      standup,
      old,
      into,
    );
    expect(
      renamedTemplateLinks(renamed, [{ id: 'ht', from: 'Tasks' }]).sort((a, b) => a.id.localeCompare(b.id)),
    ).toEqual([
      {
        id: 'i',
        extra: { TemplateFor: '[[Home/Chores]]', 'repeat-into': '[[Home/Chores]]', repeat: 'daily' },
      },
      { id: 's', extra: { ...standup.extra, templateFor: '[[Home/Chores]]' } },
    ]);
    // a template written with only the name keeps finding the database that had it
    const workRenamed = state(container, work, home, { ...workTasks, title: '' }, homeTasks, standup, old);
    expect(renamedTemplateLinks(workRenamed, [{ id: 'wt', from: 'Tasks' }])).toEqual([
      { id: 'o', extra: { templateFor: '[[Work/Untitled]]' } },
    ]);
    // a page above the database renamed, and a link that still finds its database, which is left as written
    const homeRenamed = state(
      container,
      work,
      { ...home, title: 'House' },
      workTasks,
      homeTasks,
      standup,
      old,
    );
    expect(renamedTemplateLinks(homeRenamed, [{ id: 'home', from: 'Home' }])).toEqual([
      { id: 's', extra: { ...standup.extra, templateFor: '[[House/Tasks]]' } },
    ]);
    expect(renamedTemplateLinks(workspace, [{ id: 'ht', from: 'Tasks' }])).toEqual([]);
    expect(renamedTemplateLinks(workspace, [])).toEqual([]);
  });

  it('only counts a default template that is still one of the database’s', () => {
    const withDefault = (id: string) =>
      state(container, work, home, workTasks, standup, old, {
        ...homeTasks,
        database: { ...tasks, defaultTemplate: id },
      });
    expect(defaultTemplate(withDefault('s'), 'ht')?.id).toBe('s');
    expect(defaultTemplate(withDefault('o'), 'ht')).toBeNull();
    expect(defaultTemplate(workspace, 'ht')).toBeNull();
  });

  it('leaves what a template says about itself behind', () => {
    expect(
      templateExtra({
        TemplateFor: '[[Tasks]]',
        Repeat: 'daily',
        'repeat-at': '09:00',
        'repeat-last': 'x',
        a: 1,
      }),
    ).toEqual({ a: 1 });
    expect(fillExtra(standup.extra, { title: 'Standup', date: new Date(2026, 9, 19) })).toEqual({
      Mood: 'fine',
    });
  });

  it('reads a template’s values as the database’s properties, filling in its placeholders', () => {
    const template = page({
      id: 'x',
      parentId: 't',
      title: 'Bug',
      extra: {
        templateFor: '[[Home/Tasks]]',
        'repeat-at': '09:00',
        status: 'Waiting',
        Due: '{{date}}',
        Done: true,
        Sum: 3,
        Notes: 'for {{title}}',
      },
    });
    let next = 0;
    const row = rowFromTemplate(
      tasks,
      template,
      { title: 'Crash', date: new Date(2026, 9, 19) },
      () => `o${++next}`,
    );
    expect(row.properties).toEqual({ status: 'o1', due: '2026-10-19', done: true });
    expect(row.extra).toEqual({ Sum: 3, Notes: 'for Crash' });
    expect(row.database?.properties[0]!.options.map((option) => option.name)).toEqual(['To do', 'Waiting']);
    // the database it was given is left as it was
    expect(tasks.properties[0]!.options).toHaveLength(1);
    const known = rowFromTemplate(
      tasks,
      { ...template, extra: { Status: 'to do' } },
      { title: '', date: new Date() },
      () => 'n',
    );
    expect(known).toEqual({ properties: { status: 'todo' }, extra: {}, database: null });
  });

  it('keeps the default template of a database through a save and a load', () => {
    const database: DatabaseDef = { ...tasks, defaultTemplate: 'tmpl-1' };
    const db = newPageMeta({ id: 'db', parentId: null, title: 'Tasks', kind: 'database', database });
    const text = renderPageText(
      composeFrontmatter(managedFrontmatter(db, 'Tasks', null), {}, null),
      null,
      '',
    );
    expect(text).toContain('defaultTemplate: tmpl-1');
    expect(readPageText(text).database).toEqual(database);
    expect(readPageText(text.replace('tmpl-1', '"not an id!"')).database).toEqual(tasks);
  });
});
