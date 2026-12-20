// the icon of the website a link goes to. it is looked for once, first where the page itself says it is and then
// where sites used to keep it, and kept on this computer, so a page full of links shows them all at once without
// contacting anyone again
import { desktop } from '../platform/desktop';
import type { PageHead } from '../platform/desktop';
import { getPreferences } from '../platform/preferences';

export interface SiteIcon {
  // the picture itself, small enough to keep, or its address when it can only be shown from there
  src: string;
  // nearly all black or nearly all white, which can't be seen on a page of the same colour
  tone?: 'dark' | 'light';
}

const KEY = 'morrow.siteIcons';
const MOST = 300;
// drawn at 14 pixels, and sharp on a screen with twice as many
const SIZE = 32;
// how many sites are asked at the same time
const AT_ONCE = 4;
// one address holding several apps, each with an icon of its own
const SEVERAL = new Set(['docs.google.com']);
// a page that needs an account passes on to one of these, whose icon says nothing about the link
const SIGN_IN =
  /^(?:accounts?|auth|id|login|signin|sso)\.|\/(?:login|log-in|signin|sign-in|sign_in)(?:[/?]|$)/i;

// what a link's icon is kept under, its site rather than its page
export function siteKey(url: string): string | null {
  try {
    const { protocol, hostname, pathname } = new URL(url);
    if (protocol !== 'https:' && protocol !== 'http:') return null;
    const host = hostname.replace(/^www\./, '');
    return SEVERAL.has(host) ? `${host}/${pathname.split('/')[1] ?? ''}` : host;
  } catch {
    return null;
  }
}

// whether a link was passed on to a page that only asks to sign in
export function asksToSignIn(from: string, to: string): boolean {
  const { host, pathname } = new URL(to);
  return siteKey(from) !== siteKey(to) && SIGN_IN.test(host + pathname);
}

// the addresses a site may have its icon at: the ones the page names, nearest first in size to what is drawn, and
// the one sites used before they could name any. a drawing comes after pictures, as it may pick its colours for a
// dark page, and the large ones made for phones come last
export function iconAddresses({ url, html }: PageHead): string[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  let base = url;
  try {
    base = new URL(doc.querySelector('base[href]')?.getAttribute('href') ?? '', url).href;
  } catch {
    // the page's own address does
  }
  const found: Array<{ src: string; rank: number }> = [];
  for (const link of doc.querySelectorAll('link[rel][href]')) {
    const rel = link.getAttribute('rel')!.toLowerCase().split(/\s+/);
    const phone = rel.some((word) => word.startsWith('apple-touch-icon'));
    if (!phone && !rel.includes('icon')) continue;
    let src: string;
    try {
      src = new URL(link.getAttribute('href')!.trim(), base).href;
    } catch {
      continue;
    }
    if (!/^(?:https?:|data:image\/)/i.test(src)) continue;
    const size = Number(/(\d+)x\d+/i.exec(link.getAttribute('sizes') ?? '')?.[1]) || 0;
    const drawing =
      /svg/i.test(link.getAttribute('type') ?? '') || /^data:image\/svg|\.svg(?:[?#]|$)/i.test(src);
    const forDark = /dark/i.test(link.getAttribute('media') ?? '');
    const rank = phone ? 5000 : drawing ? 3000 : size >= SIZE ? size : size ? 2000 - size : 1000;
    found.push({ src, rank: rank + (forDark ? 10_000 : 0) });
  }
  found.sort((a, b) => a.rank - b.rank);
  return [...new Set([...found.map(({ src }) => src), usualAddress(url)])];
}

const usualAddress = (url: string) => new URL('/favicon.ico', url).href;

let kept: Map<string, SiteIcon> | null = null;
function icons(): Map<string, SiteIcon> {
  if (kept) return kept;
  kept = new Map();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, SiteIcon> | null;
    for (const [key, icon] of Object.entries(raw ?? {}))
      if (typeof icon?.src === 'string' && icon.src.startsWith('data:image/')) kept.set(key, icon);
  } catch {
    // they are looked for again
  }
  return kept;
}

function keep(key: string, icon: SiteIcon): void {
  // the newest at the end, the oldest make room
  const all = icons();
  all.delete(key);
  all.set(key, icon);
  for (const oldest of all.keys()) {
    if (all.size <= MOST) break;
    all.delete(oldest);
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(all)));
  } catch {
    // no room to keep it, it is looked for again another day
  }
}

// an icon found before. a link passed on to another site has its own under its whole address, as others on the
// same site go elsewhere
export function knownIcon(url: string): SiteIcon | null {
  const key = siteKey(url);
  return (key && (icons().get(url) ?? icons().get(key))) || null;
}

// the start of a page, asked for once when both its title and its icon are wanted at the same moment
const heads = new Map<string, Promise<PageHead | null>>();
export function pageHead(url: string): Promise<PageHead | null> {
  const asked = heads.get(url);
  if (asked) return asked;
  const head = (desktop?.fetchPageHead?.(url) ?? Promise.resolve(null)).catch(() => null);
  heads.set(url, head);
  void head.then(() => setTimeout(() => heads.delete(url), 10_000));
  return head;
}

// the picture drawn small, so it can be kept, and whether it is all dark or all light. null when it can't be read
// or nothing is in it
async function drawn(picture: Blob): Promise<SiteIcon | null> {
  const address = URL.createObjectURL(picture);
  try {
    const image = new Image();
    image.src = address;
    await image.decode();
    const width = image.naturalWidth || SIZE;
    const height = image.naturalHeight || SIZE;
    const side = Math.min(SIZE, Math.max(width, height));
    const scale = side / Math.max(width, height);
    const canvas = document.createElement('canvas');
    canvas.width = side;
    canvas.height = side;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.imageSmoothingQuality = 'high';
    const across = width * scale;
    const down = height * scale;
    context.drawImage(image, (side - across) / 2, (side - down) / 2, across, down);
    const tone = toneOf(context.getImageData(0, 0, side, side).data);
    if (tone === null) return null;
    const src = canvas.toDataURL('image/png');
    return tone ? { src, tone } : { src };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(address);
  }
}

// whether everything drawn is close to black or close to white, null when nothing is drawn at all
export function toneOf(pixels: Uint8ClampedArray): SiteIcon['tone'] | null {
  let seen = 0;
  let dark = 0;
  let light = 0;
  for (let at = 0; at < pixels.length; at += 4) {
    if (pixels[at + 3]! < 100) continue;
    seen += 1;
    const most = Math.max(pixels[at]!, pixels[at + 1]!, pixels[at + 2]!);
    const least = Math.min(pixels[at]!, pixels[at + 1]!, pixels[at + 2]!);
    if (most < 70) dark += 1;
    else if (least > 215) light += 1;
  }
  if (!seen) return null;
  return dark > seen * 0.95 ? 'dark' : light > seen * 0.95 ? 'light' : undefined;
}

// some sites give their icon only to a browser, it can be shown from where it is but not kept
function shows(src: string): Promise<boolean> {
  return new Promise((resolve) => {
    const image = new Image();
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('load', () => resolve(image.naturalWidth > 0));
    image.addEventListener('error', () => resolve(false));
    image.src = src;
  });
}

// a picture written out in its own address
export function pictureIn(address: string): Blob | null {
  const parts = /^data:(image\/[\w.+-]+)((?:;[^,;]*)*),(.+)$/is.exec(address);
  if (!parts) return null;
  try {
    const body = decodeURIComponent(parts[3]!);
    return new Blob(
      [/;base64/i.test(parts[2]!) ? Uint8Array.from(atob(body), (char) => char.charCodeAt(0)) : body],
      { type: parts[1]! },
    );
  } catch {
    return null;
  }
}

async function fetched(address: string): Promise<Blob | null> {
  const picture = await desktop?.fetchImage?.(address).catch(() => null);
  return picture ? new Blob([picture.data], { type: picture.type }) : null;
}

async function look(url: string, key: string): Promise<SiteIcon | null> {
  const page = await pageHead(url);
  const head = page && !asksToSignIn(url, page.url) ? page : null;
  const addresses = head ? iconAddresses(head) : [usualAddress(url)];
  for (const address of addresses.slice(0, 4)) {
    const picture = address.startsWith('data:') ? pictureIn(address) : await fetched(address);
    const icon = picture && (await drawn(picture));
    if (!icon) continue;
    keep(head && siteKey(head.url) !== key ? url : key, icon);
    return icon;
  }
  const usual = addresses[addresses.length - 1]!;
  return (await shows(usual)) ? { src: usual } : null;
}

let asking = 0;
const queue: Array<() => void> = [];
async function inTurn<T>(job: () => Promise<T>): Promise<T> {
  if (asking >= AT_ONCE) await new Promise<void>((resolve) => queue.push(resolve));
  else asking += 1;
  try {
    return await job();
  } finally {
    // the place goes straight to the next one waiting
    const next = queue.shift();
    if (next) next();
    else asking -= 1;
  }
}

// sites that had none are not asked again until morrow opens the next time
const without = new Set<string>();
const looking = new Map<string, Promise<SiteIcon | null>>();

// the icon of a link's site, looked for when it is not known yet and either websites may load by themselves or the
// link was just turned into something that shows it
export async function findIcon(url: string, asked = false): Promise<SiteIcon | null> {
  const known = knownIcon(url);
  const key = siteKey(url);
  if (known || !key || without.has(url)) return known;
  // thirty links to one site ask it once
  const already = looking.get(key);
  if (already) {
    const icon = await already;
    if (!icon || knownIcon(url) || !icon.src.startsWith('data:')) return knownIcon(url) ?? icon;
    // the other link was passed on somewhere else, this one is asked itself
  }
  if (!asked && !getPreferences().webContent) return null;
  const search = inTurn(() => look(url, key));
  looking.set(key, search);
  try {
    const icon = await search;
    if (!icon) without.add(url);
    return icon;
  } finally {
    if (looking.get(key) === search) looking.delete(key);
  }
}
