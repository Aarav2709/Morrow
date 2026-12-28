import { describe, expect, it } from 'vitest';
import { defaultDatabase } from './database';
import { fileIdsInDoc, remapFileIds } from './doc';
import {
  atBottom,
  fileBlocks,
  fileExtension,
  fileKind,
  filesOnPage,
  replaceFile,
  withoutExtension,
  withoutLast,
  writtenAlt,
} from './files';
import { applyCommand } from './commands';
import type { Command } from './commands';
import { emptyWorkspace } from './model';
import type { DocNode, WorkspaceState } from './model';

function run(state: WorkspaceState, ...commands: Command[]): WorkspaceState {
  let next = state;
  for (const command of commands) {
    const result = applyCommand(next, command);
    if (!result.ok) throw new Error(result.error);
    next = result.value.state;
  }
  return next;
}

const doc = (...content: DocNode[]): DocNode => ({ type: 'doc', content });
const image = (fileId: string, attrs: Record<string, unknown> = {}): DocNode => ({
  type: 'image',
  attrs: { fileId, alt: '', ...attrs },
});
const canvas = (...files: string[]): DocNode =>
  doc({
    type: 'canvas',
    attrs: {
      nodes: [
        { id: 't', type: 'text', text: 'attachments/a.png', x: 0, y: 0, width: 10, height: 10 },
        ...files.map((file, i) => ({ id: `n${i}`, type: 'file', file, x: 0, y: 0, width: 10, height: 10 })),
      ],
      edges: [],
    },
  });

function vault(): WorkspaceState {
  const database = defaultDatabase(() => 'x');
  database.properties = [{ id: 'f', name: 'Files', type: 'files', options: [] }];
  const comment = { type: 'comment', attrs: { id: 'c1', body: [image('attachments/a.png')] } };
  return run(
    emptyWorkspace(),
    {
      type: 'page.create',
      id: 'words',
      parentId: null,
      now: 1,
      doc: doc(
        image('attachments/a.png', { alt: 'a', width: 200 }),
        { type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [comment] }] },
        { type: 'bulletList', content: [{ type: 'listItem', content: [image('attachments/a.png')] }] },
        image('attachments/b.png', { alt: 'b' }),
        { type: 'fileAttachment', attrs: { fileId: 'attachments/plan.pdf', name: 'plan.pdf', size: 5 } },
      ),
    },
    {
      type: 'page.create',
      id: 'board',
      parentId: null,
      now: 1,
      kind: 'canvas',
      doc: canvas('attachments/a.png'),
    },
    { type: 'page.create', id: 'covered', parentId: null, now: 1 },
    { type: 'page.setCover', id: 'covered', cover: 'attachments/a.png', now: 1 },
    { type: 'page.create', id: 'plain', parentId: null, now: 1 },
    { type: 'page.setCover', id: 'plain', cover: 'gradient-1', now: 1 },
    { type: 'page.create', id: 'db', parentId: null, now: 1, kind: 'database' },
    { type: 'database.set', id: 'db', database, now: 1 },
    { type: 'page.create', id: 'row', parentId: 'db', now: 1 },
    {
      type: 'page.setProperties',
      id: 'row',
      values: { f: ['attachments/b.png', 'attachments/a.png'] },
      now: 1,
    },
  );
}

describe('files of a vault', () => {
  it('knows the kind and the ending of a file', () => {
    expect(fileKind({ type: 'image/png' })).toBe('pictures');
    expect(fileKind({ type: 'audio/mpeg' })).toBe('media');
    expect(fileKind({ type: 'video/mp4' })).toBe('media');
    expect(fileKind({ type: 'application/pdf' })).toBe('documents');
    expect(fileExtension('Report final.v2.docx')).toBe('DOCX');
    expect(fileExtension('photo.jpeg')).toBe('JPEG');
    for (const name of ['README', '.gitignore', 'a.', 'v1.2 notes and more'])
      expect(fileExtension(name)).toBe('');
    expect(withoutExtension('photo.small.png')).toBe('photo.small');
    expect(withoutExtension('.gitignore')).toBe('.gitignore');
  });

  it('puts files at the bottom of a page, and takes just those away again', () => {
    const files = [
      { id: 'attachments/a.png', name: 'a.png', type: 'image/png', size: 4 },
      { id: 'attachments/plan.pdf', name: 'plan.pdf', type: 'application/pdf', size: 0 },
    ];
    const line = (text: string): DocNode => ({ type: 'paragraph', content: [{ type: 'text', text }] });
    const before = doc(
      image('attachments/a.png'),
      line('Words'),
      { type: 'paragraph' },
      { type: 'paragraph' },
    );
    const after = atBottom(before, fileBlocks(files));
    expect(after.content).toEqual([
      image('attachments/a.png'),
      line('Words'),
      { type: 'image', attrs: { fileId: 'attachments/a.png', alt: 'a' } },
      // a size that is not known is left out rather than shown as nothing
      { type: 'fileAttachment', attrs: { fileId: 'attachments/plan.pdf', name: 'plan.pdf', size: null } },
    ]);
    const ids = files.map(({ id }) => id);
    // the picture further up was there before, and what was written since stays
    const since = doc(...after.content!, line('More'));
    expect(withoutLast(since, ids)).toEqual(doc(image('attachments/a.png'), line('Words'), line('More')));
    expect(atBottom(undefined, fileBlocks(files)).content).toHaveLength(2);
    expect(withoutLast(atBottom(undefined, fileBlocks(files)), ids)).toEqual(doc({ type: 'paragraph' }));
  });

  it('counts a file as used wherever a page shows it', () => {
    const state = vault();
    expect(new Set(filesOnPage(state, 'words'))).toEqual(
      new Set(['attachments/a.png', 'attachments/b.png', 'attachments/plan.pdf']),
    );
    expect(filesOnPage(state, 'board')).toEqual(['attachments/a.png']);
    expect(filesOnPage(state, 'covered')).toEqual(['attachments/a.png']);
    expect(filesOnPage(state, 'plain')).toEqual([]);
    expect(filesOnPage(state, 'row')).toEqual(['attachments/b.png', 'attachments/a.png']);
    expect(filesOnPage(state, 'gone')).toEqual([]);
  });

  it('points the cards of a canvas at restored files too', () => {
    const moved = remapFileIds(
      canvas('attachments/a.png', 'kept.png'),
      new Map([['attachments/a.png', 'b.png']]),
    );
    expect(fileIdsInDoc(moved)).toEqual(['b.png', 'kept.png']);
    // words on a card that look like a path stay words
    expect((moved.content![0]!.attrs!.nodes as Array<{ text?: string }>)[0]!.text).toBe('attachments/a.png');
  });

  it('puts one file in place of another everywhere, and back again', () => {
    const before = vault();
    const old = { id: 'attachments/a.png', name: 'a.png', size: 1 };
    const file = { id: 'attachments/new one.png', name: 'new one.png', size: 9 };
    const change = replaceFile(before, old, (id) => id === old.id, file, 5);
    expect([...change.pages].sort()).toEqual(['board', 'covered', 'row', 'words']);
    const after = run(before, ...change.commands);
    for (const id of change.pages) {
      expect(filesOnPage(after, id)).toContain(file.id);
      expect(filesOnPage(after, id)).not.toContain(old.id);
    }
    const [first, , list, other] = after.docs.words!.content!;
    expect(first!.attrs).toEqual({ fileId: file.id, alt: 'new one', width: 200 });
    expect(list!.content![0]!.content![0]!.attrs).toEqual({ fileId: file.id, alt: '' });
    // every other picture is left as it is
    expect(other).toEqual(before.docs.words!.content![3]);
    // a row keeps the order of its files
    expect(after.pages.row!.properties.f).toEqual(['attachments/b.png', file.id]);
    const undone = run(after, ...change.undo(after, 6));
    expect(undone.docs).toEqual(before.docs);
    expect(undone.pages.covered!.cover).toBe(old.id);
    expect(undone.pages.row!.properties).toEqual(before.pages.row!.properties);
  });

  it('gives an attachment the name and size of the file that takes its place', () => {
    const state = vault();
    const file = { id: 'attachments/plan 2.pdf', name: 'plan 2.pdf', size: 77 };
    const old = { id: 'attachments/plan.pdf', name: 'plan.pdf', size: 5 };
    const { commands } = replaceFile(state, old, (id) => id === old.id, file, 5);
    const after = run(state, ...commands);
    expect(after.docs.words!.content!.at(-1)!.attrs).toEqual({ fileId: file.id, name: file.name, size: 77 });
  });

  it('takes a replacing back without touching the places the other file had already', () => {
    const before = vault();
    const old = { id: 'attachments/a.png', name: 'a.png', size: 1 };
    // the page of words and the row show this one too
    const file = { id: 'attachments/b.png', name: 'b.png', size: 2 };
    const change = replaceFile(before, old, (id) => id === old.id, file, 5);
    const after = run(before, ...change.commands);
    expect(after.pages.row!.properties.f).toEqual(['attachments/b.png']);
    const undone = run(after, ...change.undo(after, 6));
    expect(undone.docs).toEqual(before.docs);
    expect(undone.pages.row!.properties).toEqual(before.pages.row!.properties);
    // a page written on since keeps what was written
    const more = { type: 'paragraph', content: [{ type: 'text', text: 'More' }] };
    const written = (id: string): Command => ({
      type: 'page.setDoc',
      id,
      doc: doc(...after.docs[id]!.content!, more),
      now: 7,
    });
    const since = run(after, written('words'), written('board'));
    const back = run(since, ...change.undo(since, 8));
    expect(back.docs.words).toEqual(since.docs.words);
    expect(filesOnPage(back, 'board')).toEqual([old.id]);
    expect(back.docs.board!.content!.at(-1)).toEqual(more);
    expect(back.pages.covered!.cover).toBe(old.id);
  });

  it('keeps the words somebody wrote about a picture, and changes nothing for a file nobody uses', () => {
    expect(writtenAlt('a 2', 'attachments/a 2.png')).toBe('');
    expect(writtenAlt('a', 'attachments/a-cropped 2.png')).toBe('');
    expect(writtenAlt('Our garden', 'attachments/a.png')).toBe('Our garden');
    const state = run(emptyWorkspace(), {
      type: 'page.create',
      id: 'p',
      parentId: null,
      now: 1,
      doc: doc(image('a.png', { alt: 'Our garden' })),
    });
    const named = (id: string) => ({ id, name: id, size: 1 });
    const { commands } = replaceFile(state, named('a.png'), (id) => id === 'a.png', named('b.png'), 2);
    expect(run(state, ...commands).docs.p!.content![0]!.attrs!.alt).toBe('Our garden');
    const none = replaceFile(state, named('z.png'), (id) => id === 'z.png', named('b.png'), 2);
    expect(none).toMatchObject({ pages: [], commands: [] });
    expect(none.undo(state, 3)).toEqual([]);
  });
});
