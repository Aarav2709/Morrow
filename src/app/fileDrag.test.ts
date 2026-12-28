// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cardSize } from './canvasFiles';
import { carriesFiles, draggedFiles, dragFiles, droppedFiles, pastedFiles } from './fileDrag';
import { inParts, MAX_FILE_BYTES } from './platform/attachments';

const added: string[][] = [];
vi.mock('./workspace', () => ({
  getSession: () => ({
    currentFileId: (id: string) => id,
    addFiles: (files: Array<{ meta: { name: string } }>, place: { pageId: string | null }) => {
      added.push([place.pageId ?? '', ...files.map((file) => file.meta.name)]);
      return Promise.resolve({
        ok: true,
        value: files.map(({ meta }) => ({ ...meta, id: `attachments/${meta.name}` })),
      });
    },
  }),
}));
beforeEach(() => void added.splice(0));

const holding = (values: Record<string, string>, files: File[] = [], items: unknown[] = []) => {
  const data = { ...values };
  return {
    getData: (type: string) => data[type] ?? '',
    setData: (type: string, value: string) => void (data[type] = value),
    get types() {
      return [...Object.keys(data), ...(files.length > 0 ? ['Files'] : [])];
    },
    files,
    items,
  } as unknown as DataTransfer;
};
const entry = (name: string, inside?: unknown[]) => ({
  name,
  isFile: !inside,
  isDirectory: !!inside,
  file: (done: (file: File) => void) => done(new File(['x'], name)),
  createReader: () => {
    const parts = [inside?.slice(0, 1) ?? [], inside?.slice(1) ?? []];
    return { readEntries: (done: (found: unknown[]) => void) => done(parts.shift() ?? []) };
  },
});

describe('files dragged onto a page', () => {
  it('come back as the ones that were picked up', async () => {
    const file = { id: 'attachments/a.png', name: 'a.png', type: 'image/png', size: 4, createdAt: 1 };
    const data = holding({});
    expect(carriesFiles(data)).toBe(false);
    dragFiles(data, [file]);
    expect(carriesFiles(data)).toBe(true);
    expect(draggedFiles(data)).toEqual([file]);
    expect(await droppedFiles(data, 'p')).toEqual([file]);
    expect(data.getData('text/plain')).toBe('a.png');
    expect(added).toEqual([]);
    // what another program puts there is no file
    for (const other of ['', 'words', '{}', '[null, 3, {"id": 4, "name": "a", "type": "b"}]'])
      expect(draggedFiles(holding({ 'application/x-morrow-files': other }))).toEqual([]);
  });

  it('out of a page are the same files, not saved a second time', async () => {
    const html =
      '<img data-file-id="attachments/a.png" alt="A"><div data-file-attachment="" data-file-id="b.pdf">b.pdf</div>';
    const picture = [new File(['x'], 'image.png', { type: 'image/png' })];
    const files = await droppedFiles(holding({ 'text/html': html }, picture), 'p');
    expect(files.map(({ id, type }) => [id, type])).toEqual([
      ['attachments/a.png', 'image/png'],
      ['b.pdf', 'application/pdf'],
    ]);
    expect(added).toEqual([]);
  });

  it('are saved beside the page they are put on, the ones in folders too', async () => {
    const plain = [new File(['x'], 'a.png'), new File(['y'], 'b.txt')];
    expect(await droppedFiles(holding({}, plain), 'p')).toHaveLength(2);
    expect(added).toEqual([['p', 'a.png', 'b.txt']]);
    const items = [
      entry('Trip', [
        entry('one.jpg'),
        entry('Thumbs.db'),
        entry('Day 2', [entry('two.jpg'), entry('.DS_Store')]),
      ]),
      entry('notes.pdf'),
    ].map((found) => ({ webkitGetAsEntry: () => found }));
    const files = await droppedFiles(holding({}, plain, items), null);
    expect(files.map(({ name }) => name)).toEqual(['one.jpg', 'two.jpg', 'notes.pdf']);
  });

  it('are read a few at a time', () => {
    const file = (size: number) => ({ size }) as File;
    expect(inParts([])).toEqual([]);
    expect(inParts(Array(20).fill(file(5))).map((part) => part.length)).toEqual([8, 8, 4]);
    // never much more than one large file at once
    const large = file(MAX_FILE_BYTES);
    expect(inParts([large, file(1), file(2), large]).map((part) => part.length)).toEqual([1, 2, 1]);
  });
});

describe('files pasted on a canvas', () => {
  it('are taken when there are any, words are left alone', async () => {
    expect(pastedFiles(holding({ 'text/plain': 'words' }), 'p')).toBeNull();
    expect(pastedFiles(holding({ 'text/html': '<p>words</p>' }), 'p')).toBeNull();
    const address = 'http://morrow-file.localhost/vault/attachments/a.png';
    const own = pastedFiles(holding({ 'text/plain': address }), 'p');
    expect((await own)?.[0]?.id).toBe('attachments/a.png');
    expect(added).toEqual([]);
    await pastedFiles(holding({}, [new File(['x'], 'image.png', { type: 'image/png' })]), 'p');
    expect(added).toEqual([['p', 'image.png']]);
  });

  it('get cards of their shape, neither huge nor too small to pick', () => {
    expect(cardSize({ width: 4000, height: 3000 })).toEqual({ width: 360, height: 270 });
    expect(cardSize({ width: 300, height: 200 })).toEqual({ width: 300, height: 200 });
    expect(cardSize({ width: 16, height: 16 })).toEqual({ width: 80, height: 80 });
    expect(cardSize({ width: 3000, height: 30 })).toEqual({ width: 360, height: 40 });
    expect(cardSize(null)).toEqual({ width: 260, height: 60 });
  });
});
