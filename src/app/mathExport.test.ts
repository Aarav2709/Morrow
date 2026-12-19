import { afterEach, describe, expect, it, vi } from 'vitest';
import { mathFonts, readBuilt } from './mathExport';

describe('the fonts a page with equations is exported with', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads a font built into the code without fetching it, which the app does not allow', async () => {
    const fetched = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    vi.stubGlobal('fetch', fetched);
    expect([...(await readBuilt('data:font/woff2;base64,d09GMg=='))]).toEqual([0x77, 0x4f, 0x46, 0x32]);
    expect(fetched).not.toHaveBeenCalled();
  });

  it('leaves out a font that cannot be read rather than failing the export', async () => {
    vi.stubGlobal('fetch', (url: string) =>
      url.includes('Size3')
        ? Promise.reject(new TypeError('Failed to fetch'))
        : Promise.resolve(new Response(new Uint8Array([1, 2]))),
    );
    const fonts = await mathFonts();
    expect(fonts.has('KaTeX_Main-Regular.woff2')).toBe(true);
    expect(fonts.has('KaTeX_Size3-Regular.woff2')).toBe(false);
  });
});
