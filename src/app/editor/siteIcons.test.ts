// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setPreferences } from '../platform/preferences';
import { asksToSignIn, findIcon, iconAddresses, knownIcon, pictureIn, siteKey, toneOf } from './siteIcons';

const native = vi.hoisted(() => ({
  fetchPageHead: vi.fn<(url: string) => Promise<{ url: string; html: string }>>(),
  fetchImage: vi.fn(async () => null),
}));
vi.mock('../platform/desktop', () => ({ desktop: native }));

const page = (head: string, url = 'https://example.org/a/post') => ({
  url,
  html: `<!doctype html><html><head>${head}</head><body></body></html>`,
});

describe('the icon a site names', () => {
  it('takes a picture near the size it is drawn at, then drawings, then the ones for phones', () => {
    expect(
      iconAddresses(
        page(
          '<link rel="apple-touch-icon" sizes="180x180" href="/touch.png">' +
            '<link rel="icon" type="image/svg+xml" href="icon.svg">' +
            '<link rel="icon" sizes="16x16" href="/16.png"><link rel="icon" sizes="192x192" href="/192.png">' +
            '<link rel="icon" sizes="32x32" href="//cdn.example.org/32.png">' +
            '<link rel="manifest" href="/icon.json"><link rel="mask-icon" href="/mask.svg">',
        ),
      ),
    ).toEqual([
      'https://cdn.example.org/32.png',
      'https://example.org/192.png',
      'https://example.org/16.png',
      'https://example.org/a/icon.svg',
      'https://example.org/touch.png',
      'https://example.org/favicon.ico',
    ]);
  });

  it('reads old names, a base address and pictures written into the page, and nothing that is not a picture', () => {
    expect(
      iconAddresses(
        page(
          '<base href="https://static.example.org/v2/"><link rel="SHORTCUT ICON" href="fav.ico">' +
            '<link rel="icon" sizes="32x32" href="data:image/png;base64,AAAA"><link rel="icon" href="javascript:1">',
        ),
      ),
    ).toEqual([
      'data:image/png;base64,AAAA',
      'https://static.example.org/v2/fav.ico',
      'https://example.org/favicon.ico',
    ]);
  });

  it('is kept by site, except where one address holds several apps', () => {
    expect(siteKey('https://www.example.org/a?b')).toBe('example.org');
    expect(siteKey('https://docs.google.com/spreadsheets/d/1')).toBe('docs.google.com/spreadsheets');
    expect(siteKey('mailto:a@example.org')).toBeNull();
    expect(siteKey('nothing')).toBeNull();
  });

  it('is not taken from a page that only asks to sign in', () => {
    const doc = 'https://docs.google.com/document/d/1';
    expect(asksToSignIn(doc, 'https://accounts.google.com/v3/signin/identifier?continue=1')).toBe(true);
    expect(asksToSignIn('https://team.example.org/x', 'https://example.com/login?next=/x')).toBe(true);
    expect(asksToSignIn('https://sho.rt/1', 'https://example.org/post')).toBe(false);
    expect(asksToSignIn('https://example.org/login', 'https://www.example.org/login')).toBe(false);
  });

  it('is told apart when it is all black or all white', () => {
    const pixels = (...colours: number[][]) => new Uint8ClampedArray(colours.flat());
    expect(toneOf(pixels([20, 20, 24, 255], [0, 0, 0, 0]))).toBe('dark');
    expect(toneOf(pixels([250, 250, 250, 255], [0, 0, 0, 0]))).toBe('light');
    expect(toneOf(pixels([20, 20, 24, 255], [250, 250, 250, 255]))).toBeUndefined();
    expect(toneOf(pixels([200, 30, 30, 255]))).toBeUndefined();
    expect(toneOf(pixels([20, 20, 24, 10]))).toBeNull();
  });

  it('is read from its own address when it is written there', async () => {
    expect(await pictureIn('data:image/svg+xml,%3Csvg/%3E')?.text()).toBe('<svg/>');
    expect(await pictureIn('data:image/png;base64,aGk%3D')?.text()).toBe('hi');
    expect(pictureIn('data:text/html,hi')).toBeNull();
    expect(pictureIn('data:image/png;base64,%')).toBeNull();
  });
});

describe('asking for icons', () => {
  beforeEach(() => {
    localStorage.clear();
    native.fetchPageHead.mockReset().mockResolvedValue(page(''));
  });

  it('contacts no one while websites wait for a click, unless the link was just turned into a mention', async () => {
    setPreferences({ webContent: false });
    expect(await findIcon('https://quiet.example/')).toBeNull();
    expect(native.fetchPageHead).not.toHaveBeenCalled();
    void findIcon('https://quiet.example/', true);
    expect(native.fetchPageHead).toHaveBeenCalledTimes(1);
  });

  it('asks a site once for all its links', () => {
    setPreferences({ webContent: true });
    for (const link of ['a', 'b', 'c']) void findIcon(`https://busy.example/${link}`);
    expect(native.fetchPageHead).toHaveBeenCalledTimes(1);
  });

  it('knows no icon for an address that is not one', () => {
    expect(knownIcon('constructor')).toBeNull();
    expect(knownIcon('https://constructor/')).toBeNull();
  });
});
