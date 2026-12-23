import { describe, expect, it } from 'vitest';
import { commentThreads } from './comments';
import { fileIdsInDoc, remapFileIds } from './doc';
import { linksInDoc } from './links';
import { markdownToDoc } from './markdown/parse';
import { docToMarkdown } from './markdown/serialize';
import type { DocMark, DocNode } from './model';

const comment = (id: string, ...body: DocNode[]): DocMark => ({
  type: 'comment',
  attrs: { id, time: Date.UTC(2026, 11, 19, 5, 49), body },
});
const line = (...content: DocNode[]): DocNode => ({ type: 'paragraph', content });
const text = (words: string, ...marks: DocMark[]): DocNode => ({
  type: 'text',
  text: words,
  ...(marks.length ? { marks } : {}),
});
const page = (...content: DocNode[]): DocNode => ({ type: 'doc', content });
const options = { titleOf: () => 'Plan', resolvePage: (target: string) => (target === 'Plan' ? 'p1' : null) };
const roundTrip = (doc: DocNode) => markdownToDoc(docToMarkdown(doc, options), options);

describe('comments in a file', () => {
  it('are a span around their words, with what they say beside it', () => {
    const doc = page(
      line(text('Call '), text('the dentist', comment('c1', line(text('Before Friday')))), text('.')),
    );
    const file = docToMarkdown(doc, options);
    expect(file).toBe(
      'Call <span data-comment="c1" data-time="2026-12-19T05:49:00.000Z" data-note="Before Friday">the dentist</span>.\n',
    );
    expect(roundTrip(doc)).toEqual(doc);
  });

  it('come back whatever they say', () => {
    const body = [
      line(
        text('It costs $5 to $9, "quoted" <b> & a | with `ticks` '),
        text('bold', { type: 'bold' }),
        text(' and '),
        text('code', { type: 'code' }),
        text(' '),
        { type: 'inlineMath', attrs: { latex: 'x^2 < 3' } },
        text(' '),
        { type: 'pageLink', attrs: { id: 'p1', label: 'Plan' } },
      ),
      line(text('A second line', { type: 'textColor', attrs: { color: 'red' } })),
    ];
    const doc = page(
      line(text('I have 3 and '), text('words', comment('c1', ...body)), text(' for $x$ and `y`')),
    );
    const back = roundTrip(doc);
    expect(docToMarkdown(back, options)).toBe(docToMarkdown(doc, options));
    const read = back.content![0]!.content!.find((node) => node.marks)!;
    expect(read.text).toBe('words');
    expect(read.marks![0]!.attrs!.body).toEqual(body);
  });

  it('can be on formatted words, lie over each other and be on a page or a date', () => {
    const one = comment('c1', line(text('one')));
    const two = comment('c2', line(text('two')));
    const color: DocMark = { type: 'textColor', attrs: { color: 'blue' } };
    const doc = page(
      line(text('a ', one), text('b ', one, two), text('c', two), text(' d')),
      line(text('red', one, { type: 'bold' }, color), text(' rest')),
      line({ type: 'pageLink', attrs: { id: 'p1', label: 'Plan' }, marks: [one] }, text(' and '), {
        type: 'dateMention',
        attrs: { date: '2026-12-24' },
        marks: [two],
      }),
    );
    const words = (node: DocNode) =>
      node.content!.map((item) => [
        item.text?.trim() ?? item.type,
        (item.marks ?? []).map((m) => m.attrs?.id ?? m.type),
      ]);
    const back = roundTrip(doc);
    expect(words(back.content![0]!).filter(([word]) => word)).toEqual([
      ['a', ['c1']],
      ['b', ['c1', 'c2']],
      ['c', ['c2']],
      ['d', []],
    ]);
    expect(words(back.content![1]!)[0]).toEqual(['red', ['c1', 'bold', 'textColor']]);
    expect(words(back.content![2]!)[0]).toEqual(['pageLink', ['c1']]);
    expect(words(back.content![2]!)[2]).toEqual(['dateMention', ['c2']]);
  });

  it('survive in the cell of a table', () => {
    const cell = (type: string, node: DocNode): DocNode => ({ type, content: [line(node)] });
    const doc = page({
      type: 'table',
      content: [
        { type: 'tableRow', content: [cell('tableHeader', text('Head'))] },
        { type: 'tableRow', content: [cell('tableCell', text('cell', comment('c1', line(text('a | b')))))] },
      ],
    });
    const back = roundTrip(doc);
    const read = back.content![0]!.content![1]!.content![0]!.content![0]!.content![0]!;
    expect(read.marks![0]!.attrs!.body).toEqual([line(text('a | b'))]);
  });

  it('are left out of words copied to other apps', () => {
    const doc = page(line(text('the dentist', comment('c1', line(text('Before Friday'))))));
    expect(docToMarkdown(doc, { ...options, plain: true }).trim()).toBe('the dentist');
  });
});

describe('what comments hold', () => {
  const file: DocNode = { type: 'fileAttachment', attrs: { fileId: 'files/a.pdf', name: 'a.pdf' } };
  const link: DocNode = { type: 'pageLink', attrs: { id: 'p1', label: 'Plan' } };
  const doc = page(line(text('words', comment('c1', line(link), file))));

  it('counts as links and files of the page', () => {
    expect(linksInDoc(doc).map((item) => item.targetId)).toEqual(['p1']);
    expect(fileIdsInDoc(doc)).toEqual(['files/a.pdf']);
    expect(fileIdsInDoc(remapFileIds(doc, new Map([['files/a.pdf', 'files/b.pdf']])))).toEqual([
      'files/b.pdf',
    ]);
  });

  it('is listed with the words it is about, two on the same words together', () => {
    const [one, two, three] = ['c1', 'c2', 'c3'].map((id) => comment(id, line(text(id))));
    const threads = commentThreads(
      page(line(text('same', one!, two!), text(' and '), text('other', three!)), line(text('more', three!))),
    );
    expect(threads.map((thread) => thread.comments.map((item) => item.id))).toEqual([['c1', 'c2'], ['c3']]);
  });
});
