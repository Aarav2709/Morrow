// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { unzipAll } from './importFiles';

const names = (files: Record<string, Uint8Array>) => unzipAll(zipSync(files)).map((entry) => entry.path);

describe('a zip opened in memory', () => {
  const part = (name: string) => zipSync({ [name]: strToU8('words') });

  it('opens the parts of a large export', () => {
    expect(names({ 'Part-1.zip': part('One.md'), 'Part-2.zip': part('Two.md') })).toEqual([
      'One.md',
      'Two.md',
    ]);
    expect(names({ 'Outer.zip': zipSync({ 'Part-1.zip': part('One.md') }) })).toEqual(['One.md']);
  });

  it('leaves a zip beside pages, or one that is none, a file', () => {
    expect(names({ 'Page.md': strToU8('x'), 'Files.zip': part('One.md') })).toEqual(['Page.md', 'Files.zip']);
    expect(names({ 'Broken.zip': strToU8('not a zip') })).toEqual(['Broken.zip']);
  });
});
