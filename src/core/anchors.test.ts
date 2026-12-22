import { describe, expect, it } from 'vitest';
import { blockLabel } from './anchors';
import { markdownToDoc } from './markdown/parse';

describe('what a link to a block says', () => {
  const doc = markdownToDoc(
    `Buy **milk** and eggs ^a1

- Item ^b2

![A map](https://a.example/m.png "The way there") ^c3

${'word '.repeat(30)}^d4

 ^e5
`,
  );
  it('is the first words of it, or a picture’s caption', () => {
    expect(blockLabel(doc, '^a1')).toBe('Buy milk and eggs');
    expect(blockLabel(doc, '^b2')).toBe('Item');
    expect(blockLabel(doc, '^c3')).toBe('The way there');
    const long = blockLabel(doc, '^d4')!;
    expect(long.endsWith('word…')).toBe(true);
    expect(long.length).toBeLessThanOrEqual(61);
  });
  it('is nothing for a block that is gone', () => {
    expect(blockLabel(doc, '^gone')).toBeNull();
  });
});
