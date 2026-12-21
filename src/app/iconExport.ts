// icons that are not emoji as html for a file, which has to hold them itself: a flat icon as the svg it is drawn
// with, a picture of your own as that picture
import { mimeType } from '../core/importer';
import { TEXT_HEX } from '../core/model';
import type { DocNode } from '../core/model';
import { bytesToBase64 } from '../core/portability';
import { emojiElement } from './components/Emoji';
import { parseFlatIcon } from './components/flatIcons';
import { CUSTOM_PREFIX, customEmoji, loadCustomEmoji } from './customEmoji';
import { desktop } from './platform/desktop';

// the icons callouts in a page were given
export function iconsInDoc(doc: DocNode | undefined): string[] {
  if (!doc) return [];
  const own = doc.type === 'callout' && typeof doc.attrs?.icon === 'string' ? [doc.attrs.icon] : [];
  return [...own, ...(doc.content ?? []).flatMap(iconsInDoc)];
}

export async function drawIcons(
  icons: Array<string | null | undefined>,
): Promise<(icon: string) => string | null> {
  const drawn = new Map<string, string>();
  for (const icon of new Set(icons)) {
    if (!icon) continue;
    const flat = parseFlatIcon(icon);
    if (flat) {
      const svg = emojiElement(icon).querySelector('svg');
      if (!svg) continue;
      svg.removeAttribute('class');
      svg.setAttribute('width', '1em');
      svg.setAttribute('height', '1em');
      if (flat.color) svg.setAttribute('style', `color:${TEXT_HEX[flat.color]}`);
      drawn.set(icon, svg.outerHTML);
    } else if (icon.startsWith(CUSTOM_PREFIX)) {
      await loadCustomEmoji();
      const own = customEmoji(icon.slice(CUSTOM_PREFIX.length));
      const bytes = own ? await desktop?.vault?.readBytes(own.path) : null;
      if (own && bytes)
        drawn.set(
          icon,
          `<img src="data:${mimeType(own.path)};base64,${bytesToBase64(bytes)}" alt=":${own.name}:">`,
        );
    }
  }
  return (icon) => drawn.get(icon) ?? null;
}
