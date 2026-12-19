// formulas in an html export or a published site: katex's own markup, which looks as it does in the app, with
// mathml beside it for screen readers. its stylesheet and fonts go with the page so nothing is loaded from elsewhere
import katex from 'katex';
import katexCss from 'katex/dist/katex.min.css?raw';
import { base64ToBytes } from '../core/portability';

const FONTS = import.meta.glob('/node_modules/katex/dist/fonts/*.woff2', {
  query: '?url',
  import: 'default',
}) as Record<string, () => Promise<string>>;

export function renderMathHtml(latex: string, display: boolean): string {
  return katex.renderToString(latex, { output: 'htmlAndMathml', displayMode: display, throwOnError: false });
}

export function usesMath(html: string): boolean {
  return html.includes('class="katex');
}

// katex's stylesheet with each font read from where fontUrl says, woff2 only as every current browser reads it
export function mathStyles(fontUrl: (name: string) => string): string {
  return katexCss.replace(/src:url\(fonts\/([\w-]+)\.woff2\)[^;}]*/g, (_, name: string) => {
    return `src:url(${fontUrl(`${name}.woff2`)}) format("woff2")`;
  });
}

// what a file built into the app holds. a small one is put in the code itself as a data address, which the
// app's own security policy refuses to fetch, so that one is read right here
export async function readBuilt(url: string): Promise<Uint8Array> {
  const inline = /^data:[^,]*;base64,(.*)$/s.exec(url)?.[1];
  if (inline !== undefined) return base64ToBytes(inline);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} could not be read.`);
  return new Uint8Array(await response.arrayBuffer());
}

export async function mathFonts(): Promise<Map<string, Uint8Array>> {
  const fonts = new Map<string, Uint8Array>();
  await Promise.all(
    Object.entries(FONTS).map(async ([path, load]) => {
      // the page is still worth having with one font missing, its characters show in another
      const bytes = await load()
        .then(readBuilt)
        .catch(() => null);
      if (bytes) fonts.set(path.split('/').pop()!, bytes);
    }),
  );
  return fonts;
}
