// what html() in a formula gives, built from the few tags and styles that only change how words look. nothing in it
// runs, and nothing in it reaches the web before it is clicked
import { createElement } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { openExternal } from '../../platform/desktop';

const TAGS = new Set(
  (
    'a abbr b blockquote br code dd del details div dl dt em h1 h2 h3 h4 h5 h6 hr i ins kbd li mark meter ol p pre ' +
    'progress q s small span strong sub summary sup table tbody td th thead tr u ul'
  ).split(' '),
);
// what these hold is not words
const DROPPED = new Set('script style iframe object embed template noscript svg math head'.split(' '));
const EMPTY = new Set(['br', 'hr']);
const STYLES = [
  'background-color',
  'border-color',
  'border-radius',
  'border-style',
  'border-width',
  'color',
  'display',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'gap',
  'height',
  'letter-spacing',
  'line-height',
  'margin-bottom',
  'margin-left',
  'margin-right',
  'margin-top',
  'max-width',
  'min-width',
  'opacity',
  'padding-bottom',
  'padding-left',
  'padding-right',
  'padding-top',
  'text-align',
  'text-decoration-line',
  'text-transform',
  'white-space',
  'width',
];
const MOST_NODES = 1000;

function styleOf(element: HTMLElement): CSSProperties | undefined {
  const entries = STYLES.flatMap((name) => {
    const value = element.style.getPropertyValue(name);
    // an address in a style would be fetched as soon as it shows
    if (!value || value === 'initial' || /url|image|\\/i.test(value)) return [];
    return [[name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase()), value]];
  });
  return entries.length ? (Object.fromEntries(entries) as CSSProperties) : undefined;
}

export function readHtml(html: string): ReactNode {
  let count = 0;
  const read = (node: Node, key: number): ReactNode => {
    if (++count > MOST_NODES) return null;
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (!(node instanceof HTMLElement)) return null;
    const tag = node.localName;
    if (DROPPED.has(tag)) return null;
    const children = EMPTY.has(tag) ? undefined : [...node.childNodes].map(read);
    const props: Record<string, unknown> = { key, style: styleOf(node), title: node.title || undefined };
    if (tag === 'a') {
      const href = node.getAttribute('href') ?? '';
      if (!/^(https?|mailto):/i.test(href)) return createElement('span', props, children);
      return createElement(
        'a',
        {
          ...props,
          href,
          onClick: (event: React.MouseEvent) => {
            event.preventDefault();
            openExternal(href);
          },
        },
        children,
      );
    }
    if (tag === 'progress' || tag === 'meter')
      for (const name of ['value', 'max', 'min', 'low', 'high', 'optimum']) {
        const given = node.getAttribute(name);
        if (given !== null && Number.isFinite(Number(given))) props[name] = Number(given);
      }
    // a tag morrow does not know keeps the words in it
    return createElement(TAGS.has(tag) ? tag : 'span', props, children);
  };
  return [...new DOMParser().parseFromString(html, 'text/html').body.childNodes].map(read);
}
