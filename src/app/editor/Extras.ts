import type { Mermaid } from 'mermaid';
import { createElement, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { EmbeddedAgentButton, EmbeddedAgentChat } from '../assistant/EmbeddedAgentBlock';
import { ButtonBlock } from './ButtonBlock';
import { hostPage } from './hostPage';
import { SHOW_EVENT } from './showAround';
import {
  Extension,
  InputRule,
  Mark,
  markInputRule,
  markPasteRule,
  mergeAttributes,
  Node,
  textblockTypeInputRule,
} from '@tiptap/core';
import type { Editor, NodeViewRenderer } from '@tiptap/core';
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight';
import { BlockMath, InlineMath } from '@tiptap/extension-mathematics';
import type { Node as PmNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { EditorView } from '@tiptap/pm/view';
import { common, createLowlight } from 'lowlight';
import { calloutEmoji, CALLOUT_TONES, COLORS } from '../../core/model';
import type { CalloutTone, ColorName } from '../../core/model';
import { tagClass } from '../../core/tags';
import { emojiElement } from '../components/Emoji';
import { getPreferences, setPreferences } from '../platform/preferences';
import { desktop, openExternal } from '../platform/desktop';
import { openDialog } from '../ui';
import { calloutIcon } from '../../core/markdown/serialize';
import { captionUnder } from './Media';
import { t } from '../i18n';
import type { TranslationKey } from '../i18n';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    highlight: {
      toggleHighlight: () => ReturnType;
      setHighlightColor: (color: ColorName | null) => ReturnType;
    };
    textColor: {
      setTextColor: (color: ColorName | null) => ReturnType;
    };
  }
}

const BaseBlock = lazy(() =>
  import('../components/bases/BasePage').then((module) => ({ default: module.BaseBlock })),
);

const colorAttribute = (prefix: 'text' | 'bg') => ({
  color: {
    default: null,
    parseHTML: (element: HTMLElement) => {
      const value = element.getAttribute('data-color');
      return COLORS.includes(value as ColorName) ? value : null;
    },
    renderHTML: (attributes: Record<string, unknown>) =>
      attributes.color
        ? { 'data-color': attributes.color, class: `${prefix}-${String(attributes.color)}` }
        : {},
  },
});

// ==text== in markdown, <mark> on the page, optionally in one of the nine colours
export const Highlight = Mark.create({
  name: 'highlight',
  addAttributes() {
    return colorAttribute('bg');
  },
  parseHTML() {
    return [{ tag: 'mark' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['mark', mergeAttributes(HTMLAttributes), 0];
  },
  addCommands() {
    return {
      toggleHighlight:
        () =>
        ({ commands }) =>
          commands.toggleMark(this.name),
      setHighlightColor:
        (color) =>
        ({ commands }) =>
          color === null ? commands.unsetMark(this.name) : commands.setMark(this.name, { color }),
    };
  },
  addKeyboardShortcuts() {
    // on words that are highlighted or coloured it takes both off, otherwise it highlights them
    return {
      'Mod-Shift-h': () => {
        const { editor } = this;
        if (editor.isActive('highlight') || editor.isActive('textColor'))
          return editor.chain().unsetMark('highlight').unsetMark('textColor').run();
        // the colour picked last time, a highlight or coloured words, rather than always yellow
        const last = getPreferences().lastColor;
        if (last?.kind === 'text') return editor.commands.setTextColor(last.color);
        if (last) return editor.commands.setHighlightColor(last.color);
        return editor.commands.toggleHighlight();
      },
    };
  },
  addInputRules() {
    return [markInputRule({ find: /(?:^|\s)(==(?!\s+==)((?:[^=]+))==(?!\s+==))$/, type: this.type })];
  },
  addPasteRules() {
    return [markPasteRule({ find: /(?:^|\s)(==(?!\s+==)((?:[^=]+))==(?!\s+==))/g, type: this.type })];
  },
});

// coloured text, written as a span with a colour so other markdown apps show it too
export const TextColor = Mark.create({
  name: 'textColor',
  addAttributes() {
    return colorAttribute('text');
  },
  parseHTML() {
    return [{ tag: 'span[data-color]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes), 0];
  },
  addCommands() {
    return {
      setTextColor:
        (color) =>
        ({ commands }) =>
          color === null ? commands.unsetMark(this.name) : commands.setMark(this.name, { color }),
    };
  },
});

function setAttrs(view: EditorView, getPos: () => number | undefined, attrs: Record<string, unknown>): void {
  const pos = getPos();
  if (pos === undefined) return;
  const node = view.state.doc.nodeAt(pos);
  if (!node) return;
  view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }));
}

// markdown or html morrow does not edit as blocks, shown as written and saved exactly as it was
export const RawBlock = Node.create({
  name: 'rawBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return { text: { default: '' } };
  },
  parseHTML() {
    return [{ tag: 'pre[data-raw-block]', getAttrs: (element) => ({ text: element.textContent ?? '' }) }];
  },
  renderHTML({ node }) {
    return ['pre', { 'data-raw-block': '' }, String(node.attrs.text ?? '')];
  },
  addNodeView() {
    return ({ node, getPos, editor }) => {
      let current = node;
      const dom = document.createElement('div');
      dom.className = 'raw-block';
      dom.contentEditable = 'false';
      const label = document.createElement('span');
      label.className = 'raw-block-label';
      label.textContent = t('editor.keptAsWritten');
      const pre = document.createElement('pre');
      pre.textContent = String(node.attrs.text ?? '');
      dom.append(label, pre);
      const edit = () => {
        if (!editor.isEditable) return;
        openDialog({
          kind: 'source',
          title: t('editor.editAsWritten'),
          value: String(current.attrs.text ?? ''),
          language: 'markdown',
          onSave: (text) => setAttrs(editor.view, getPos, { text }),
        });
      };
      dom.addEventListener('dblclick', edit);
      return {
        dom,
        update(updated) {
          if (updated.type !== current.type) return false;
          current = updated;
          pre.textContent = String(updated.attrs.text ?? '');
          return true;
        },
      };
    };
  },
});

// a formula left empty is removed
const editMath = (view: EditorView, node: PmNode, pos: number) => {
  const removeIfEmpty = () => {
    const current = view.state.doc.nodeAt(pos);
    if (current?.type === node.type && !String(current.attrs.latex ?? '').trim())
      view.dispatch(view.state.tr.delete(pos, pos + current.nodeSize));
  };
  openDialog({
    kind: 'math',
    value: String(node.attrs.latex ?? ''),
    block: node.type.name === 'blockMath',
    onCancel: () => {
      removeIfEmpty();
      view.focus();
    },
    onSave: (latex) => {
      const current = view.state.doc.nodeAt(pos);
      if (!current || current.type !== node.type) return;
      const { tr } = view.state;
      if (!latex.trim()) tr.delete(pos, pos + current.nodeSize);
      else tr.setNodeMarkup(pos, undefined, { ...current.attrs, latex });
      view.dispatch(tr);
      view.focus();
    },
  });
};

// opens the first formula found close to a position, used right after inserting one
export function editMathNear(editor: Editor, around: number): void {
  const { doc } = editor.state;
  let found: { node: PmNode; pos: number } | null = null;
  doc.nodesBetween(Math.max(0, around - 2), Math.min(doc.content.size, around + 4), (node, pos) => {
    if (!found && (node.type.name === 'blockMath' || node.type.name === 'inlineMath')) found = { node, pos };
    return !found;
  });
  const hit = found as { node: PmNode; pos: number } | null;
  if (hit) editMath(editor.view, hit.node, hit.pos);
}

// typing formulas: $inline$ as obsidian writes them, with prices like $5 and $10 staying text, and $$ to
// start one: on an empty line it is a formula of its own, inside a sentence an inline one. both open for typing
const InlineMathDollar = Extension.create({
  name: 'inlineMathDollar',
  addInputRules() {
    const editor = this.editor;
    const inline = editor.schema.nodes.inlineMath;
    const block = editor.schema.nodes.blockMath;
    if (!inline || !block) return [];
    const openSoon = (pos: number) => setTimeout(() => editMathNear(editor, pos));
    return [
      new InputRule({
        find: /(?<![\\$\w])\$([^\s$](?:[^$\n]*[^\s$])?)\$$/,
        handler: ({ state, range, match }) => {
          state.tr.replaceWith(range.from, range.to, inline.create({ latex: match[1] }));
        },
      }),
      new InputRule({
        find: /(?<!\$)\$\$$/,
        handler: ({ state, range }) => {
          const $from = state.doc.resolve(range.from);
          const alone =
            $from.parent.type.name === 'paragraph' &&
            range.from === $from.start() &&
            range.to === $from.end();
          if (alone && $from.node(-1).canReplaceWith($from.index(-1), $from.indexAfter(-1), block)) {
            state.tr.replaceWith($from.before(), $from.after(), block.create({ latex: '' }));
            openSoon($from.before());
          } else {
            state.tr.replaceWith(range.from, range.to, inline.create({ latex: '' }));
            openSoon(range.from);
          }
        },
      }),
    ];
  },
});

// katex is asked for the drawn formula only. it otherwise adds a hidden mathml copy of each one, a quarter
// of everything on a page of maths, which the browser still has to style and lay out when the page opens
export function mathExtensions() {
  return [
    // copied as text an equation is what it was written as, between dollar signs
    InlineMath.extend({ renderText: ({ node }) => `$${String(node.attrs.latex)}$` }).configure({
      katexOptions: { throwOnError: false, strict: false, output: 'html' },
      onClick: (node, pos) => {
        const view = currentView(node);
        if (view) editMath(view, node, pos);
      },
    }),
    BlockMath.configure({
      katexOptions: { throwOnError: false, displayMode: true, strict: false, output: 'html' },
      onClick: (node, pos) => {
        const view = currentView(node);
        if (view) editMath(view, node, pos);
      },
    }),
    InlineMathDollar,
  ];
}

// the math click handler only gets the node, the editor that holds it is found through the dom
let activeView: EditorView | null = null;
const MathViewTracker = Extension.create({
  name: 'mathViewTracker',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('mathViewTracker'),
        view: (view) => {
          const track = () => (activeView = view);
          view.dom.addEventListener('mousedown', track, true);
          view.dom.addEventListener('focusin', track);
          return {
            destroy: () => {
              view.dom.removeEventListener('mousedown', track, true);
              view.dom.removeEventListener('focusin', track);
              if (activeView === view) activeView = null;
            },
          };
        },
      }),
    ];
  },
});
function currentView(_node: PmNode): EditorView | null {
  return activeView && !activeView.isDestroyed ? activeView : null;
}
export { MathViewTracker };

const lowlight = createLowlight(common);
export const CODE_LANGUAGES = [
  ...lowlight.listLanguages(),
  'mermaid',
  'base',
  'agent-client',
  'agent-button',
  'button',
].sort();

// how a language is named in the list, typescript as TypeScript
const LANGUAGE_NAMES: Record<string, string> = {
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  cpp: 'C++',
  csharp: 'C#',
  css: 'CSS',
  html: 'HTML',
  xml: 'XML',
  json: 'JSON',
  yaml: 'YAML',
  sql: 'SQL',
  php: 'PHP',
  graphql: 'GraphQL',
  scss: 'SCSS',
  less: 'Less',
  objectivec: 'Objective-C',
  vbnet: 'VB.NET',
  wasm: 'WebAssembly',
  ini: 'INI',
  makefile: 'Makefile',
  plaintext: 'Plain text',
  'agent-client': 'Agent chat',
  'agent-button': 'Agent button',
  button: 'Button',
  base: 'Base',
  mermaid: 'Mermaid',
  bash: 'Bash',
  shell: 'Shell',
  powershell: 'PowerShell',
};
export function codeLanguageName(language: string): string {
  return LANGUAGE_NAMES[language] ?? language.charAt(0).toUpperCase() + language.slice(1);
}

// a code block's language picked from the list. the next code block starts in it, unless it draws something
export function setCodeLanguage(view: EditorView, pos: number, language: string): void {
  const node = view.state.doc.nodeAt(pos);
  if (!node || node.type.name !== 'codeBlock') return;
  view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, language: language || null }));
  if (!['mermaid', 'base', 'agent-client', 'agent-button', 'button'].includes(language))
    setPreferences({ codeLanguage: language });
}

// mermaid is large, it loads the first time a page has a diagram on it
let mermaidReady: Promise<Mermaid> | null = null;
let diagramCount = 0;
let diagramTheme: string | null = null;

function configureMermaid(mermaid: Mermaid): void {
  const dark = document.documentElement.dataset.theme === 'dark';
  // the base theme tinted with morrow's colours, so diagrams belong on the page
  // webkit, the web view on macos and linux, draws the html mermaid puts in its boxes in the wrong place or
  // cut off, labels drawn as svg text come out right there
  const webkit = desktop?.platform === 'darwin' || /AppleWebKit(?!.*Chrome)/.test(navigator.userAgent);
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    ...(webkit ? { htmlLabels: false, flowchart: { htmlLabels: false } } : {}),
    fontFamily: 'Inter Variable, system-ui, sans-serif',
    themeVariables: dark
      ? {
          background: '#191919',
          primaryColor: '#1d2b3f',
          primaryBorderColor: '#4c8df6',
          primaryTextColor: '#e8e8e8',
          secondaryColor: '#2a2140',
          tertiaryColor: '#202020',
          lineColor: '#8b9099',
          textColor: '#e8e8e8',
          fontSize: '14px',
        }
      : {
          background: '#ffffff',
          primaryColor: '#e9f2fe',
          primaryBorderColor: '#2f80ed',
          primaryTextColor: '#1f2328',
          secondaryColor: '#f1eafe',
          tertiaryColor: '#f7f7f5',
          lineColor: '#8a8f98',
          textColor: '#1f2328',
          fontSize: '14px',
        },
  });
}

// diagrams on screen draw themselves again when the theme changes
const redrawers = new Set<() => void>();
let themeWatcher: MutationObserver | null = null;
function onThemeChange(redraw: () => void): () => void {
  if (!themeWatcher) {
    themeWatcher = new MutationObserver(() => redrawers.forEach((fn) => fn()));
    themeWatcher.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }
  redrawers.add(redraw);
  return () => redrawers.delete(redraw);
}
export async function renderMermaid(source: string): Promise<{ html: string; error: boolean }> {
  if (!source.trim()) return { html: '', error: false };
  mermaidReady ??= import('mermaid').then(({ default: mermaid }) => mermaid);
  try {
    const mermaid = await mermaidReady;
    const theme = document.documentElement.dataset.theme ?? 'light';
    if (theme !== diagramTheme) {
      diagramTheme = theme;
      configureMermaid(mermaid);
    }
    // boxes are sized to their words, measured in the page's font once it has loaded
    await document.fonts?.ready;
    const { svg } = await mermaid.render(`morrow-diagram-${++diagramCount}`, source);
    return { html: svg, error: false };
  } catch (error) {
    document.querySelectorAll('[id^="dmorrow-diagram-"]').forEach((element) => element.remove());
    return {
      html: t('editor.diagramMistake', {
        error: error instanceof Error ? (error.message.split('\n')[0] ?? '') : t('topBar.unknownError'),
      }),
      error: true,
    };
  }
}

// the page an html block draws, in the page's own type and colours so a widget sits in with the rest.
// the frame is sandboxed without scripts, so what is drawn can't run code, send forms or reach morrow
function previewDocument(source: string, host: HTMLElement): string {
  const style = getComputedStyle(host);
  // the same colour scheme as the page around it, otherwise the frame paints a background of its own
  const scheme = getComputedStyle(document.documentElement).colorScheme || 'normal';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
:root { color-scheme: ${scheme}; }
html, body { background: transparent; }
body { margin: 0; padding: 12px; font-family: ${style.fontFamily}; font-size: ${style.fontSize}; line-height: 1.5; color: ${style.color}; overflow-wrap: anywhere; }
img, video, svg { max-width: 100%; height: auto; }
</style></head><body>${source}</body></html>`;
}

// a sandboxed frame for an html block, as tall as what it draws
function createPreviewFrame(): {
  frame: HTMLIFrameElement;
  show: (source: string, host: HTMLElement) => void;
} {
  const frame = document.createElement('iframe');
  frame.className = 'html-preview';
  // same origin, so its height can be read, but no scripts, which together keep it shut in
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.title = t('editor.htmlPreview');
  const fit = () => {
    const root = frame.contentDocument?.documentElement;
    if (!root) return;
    frame.style.height = `${Math.min(Math.max(root.scrollHeight, 24), 1600)}px`;
  };
  frame.addEventListener('load', () => {
    const doc = frame.contentDocument;
    if (!doc) return;
    fit();
    // pictures load after the page does and make it taller
    doc.addEventListener('load', fit, true);
    // a link opens in the browser, the frame never goes anywhere
    doc.addEventListener('click', (event) => {
      const link = (event.target as Element | null)?.closest?.('a[href]');
      if (!link) return;
      event.preventDefault();
      const href = link.getAttribute('href') ?? '';
      if (/^(https?|mailto):/i.test(href)) openExternal(href);
    });
  });
  // the width changes with the page, and the words wrap to a new height
  new ResizeObserver(fit).observe(frame);
  return {
    frame,
    show: (source, host) => {
      frame.srcdoc = previewDocument(source, host);
    },
  };
}

// a new code block starts in the language the last one was set to, so a page of python stays python
const lastLanguage = () => getPreferences().codeLanguage || null;

// highlighted code, the language is picked from a list above each block
export const CodeBlock = CodeBlockLowlight.extend({
  addCommands() {
    return {
      setCodeBlock:
        (attributes) =>
        ({ commands }) =>
          commands.setNode(this.name, attributes ?? { language: lastLanguage() }),
      toggleCodeBlock:
        (attributes) =>
        ({ commands }) =>
          commands.toggleNode(this.name, 'paragraph', attributes ?? { language: lastLanguage() }),
    };
  },
  addInputRules() {
    return [/^```([a-z]+)?[\s\n]$/, /^~~~([a-z]+)?[\s\n]$/].map((find) =>
      textblockTypeInputRule({
        find,
        type: this.type,
        getAttributes: (match) => ({ language: match[1] ?? lastLanguage() }),
      }),
    );
  },
  addNodeView() {
    return ({ node, getPos, editor }) => {
      let current = node;
      const dom = document.createElement('div');
      dom.className = 'code-block';
      // the language, picked from morrow's own list, see SearchPicker, which the page shows for it
      const select = document.createElement('button');
      select.type = 'button';
      select.className = 'code-language';
      select.contentEditable = 'false';
      select.setAttribute('aria-label', t('editor.codeLanguage'));
      select.setAttribute('aria-haspopup', 'listbox');
      const sync = () => {
        const language = String(current.attrs.language ?? '');
        select.textContent = language ? codeLanguageName(language) : t('editor.plainText');
        select.dataset.language = language;
        select.disabled = !editor.isEditable;
      };
      sync();
      editor.on('editable', sync);
      select.addEventListener('click', (event) => {
        event.preventDefault();
        const pos = getPos();
        if (pos === undefined || !editor.isEditable) return;
        select.dispatchEvent(
          new CustomEvent('morrow:code-language', {
            bubbles: true,
            detail: { pos, anchor: select, language: String(current.attrs.language ?? '') },
          }),
        );
      });
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      pre.append(code);
      // mermaid blocks draw their diagram underneath, the code folds away once there is one
      const diagram = document.createElement('div');
      diagram.className = 'mermaid-diagram';
      diagram.contentEditable = 'false';
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'code-toggle';
      toggle.contentEditable = 'false';
      let showCode = current.textContent.trim() === '';
      let drawn = '';
      let timer: ReturnType<typeof setTimeout> | null = null;
      // mermaid draws a diagram, a base shows the pages it finds, an html block set to show its
      // preview draws its page, all from the text in the block
      const isBase = () => current.attrs.language === 'base';
      const isAgentClient = () => current.attrs.language === 'agent-client';
      const isAgentButton = () => current.attrs.language === 'agent-button';
      const isAgentBlock = () => isAgentClient() || isAgentButton();
      // a notion style button, its steps written as yaml in the block
      const isButton = () => current.attrs.language === 'button';
      const isPreview = () => current.attrs.language === 'html' && current.attrs.preview === true;
      const isMermaid = () =>
        current.attrs.language === 'mermaid' || isBase() || isPreview() || isAgentBlock() || isButton();
      let preview: ReturnType<typeof createPreviewFrame> | null = null;
      let agentRoot: Root | null = null;
      let agentKind: 'chat' | 'button' | 'action' | 'base' | null = null;
      const layout = () => {
        const mermaid = isMermaid();
        dom.classList.toggle('is-mermaid', mermaid);
        dom.classList.toggle('is-base', isBase());
        dom.classList.toggle('is-preview', isPreview());
        dom.classList.toggle('is-agent-block', isAgentBlock());
        dom.classList.toggle('is-button-block', isButton());
        dom.classList.toggle('hide-code', mermaid && !showCode);
        diagram.hidden = !mermaid;
        // a base has the way to its text among its own buttons
        toggle.hidden = !mermaid || (isBase() && !showCode);
        toggle.textContent = showCode
          ? t('editor.hideCode')
          : isPreview()
            ? t('editor.editHtml')
            : isAgentBlock()
              ? t('acp.editBlock')
              : isButton()
                ? t('buttons.editSource')
                : t('editor.editDiagram');
      };
      const draw = () => {
        if (!isMermaid()) {
          drawn = '';
          if (agentRoot) {
            agentRoot.unmount();
            agentRoot = null;
            agentKind = null;
          }
          return;
        }
        const source = current.textContent;
        if (isButton()) {
          if (source === drawn && agentRoot && agentKind === 'action') return;
          drawn = source;
          if (timer) clearTimeout(timer);
          if (!agentRoot || agentKind !== 'action') {
            agentRoot?.unmount();
            diagram.replaceChildren();
            agentRoot = createRoot(diagram);
            agentKind = 'action';
          }
          diagram.classList.remove('is-error');
          // the page around the block runs it, it knows which page this is and has the editor to put blocks in
          const ask = (name: string, detail: Record<string, unknown>) => {
            const pos = getPos();
            if (pos === undefined) return;
            dom.dispatchEvent(new CustomEvent(name, { bubbles: true, detail: { ...detail, pos } }));
          };
          agentRoot.render(
            createElement(ButtonBlock, {
              source,
              onRun: () => ask('morrow:button-run', {}),
              onEdit: (anchor: HTMLElement) => {
                if (editor.isEditable) ask('morrow:button-edit', { anchor });
              },
            }),
          );
          return;
        }
        if (isBase()) {
          if (source === drawn && agentRoot && agentKind === 'base') return;
          if (timer) clearTimeout(timer);
          const paint = () => {
            drawn = source;
            if (!agentRoot || agentKind !== 'base') {
              agentRoot?.unmount();
              diagram.replaceChildren();
              agentRoot = createRoot(diagram);
              agentKind = 'base';
            }
            diagram.classList.remove('is-error');
            const block = createElement(BaseBlock, {
              source,
              self: hostPage(editor),
              onChange: (text: string) => {
                const pos = getPos();
                const written = pos === undefined ? null : editor.state.doc.nodeAt(pos);
                if (!editor.isEditable || pos === undefined || !written) return;
                const words = text ? [editor.schema.text(text)] : [];
                editor.view.dispatch(
                  editor.state.tr.replaceWith(pos + 1, pos + 1 + written.content.size, words),
                );
              },
              onWrite: () => {
                showCode = true;
                layout();
              },
            });
            agentRoot.render(createElement(Suspense, { fallback: null }, block));
          };
          // what is typed is drawn once it rests, a change made in the views right away
          if (showCode && agentKind === 'base') timer = setTimeout(paint, 350);
          else paint();
          return;
        }
        if (isAgentBlock()) {
          const wantKind = isAgentClient() ? 'chat' : 'button';
          if (source === drawn && agentRoot && agentKind === wantKind) return;
          drawn = source;
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            if (!agentRoot || agentKind !== wantKind) {
              agentRoot?.unmount();
              diagram.replaceChildren();
              agentRoot = createRoot(diagram);
              agentKind = wantKind;
            }
            diagram.classList.remove('is-error');
            agentRoot.render(
              wantKind === 'chat'
                ? createElement(EmbeddedAgentChat, { source })
                : createElement(EmbeddedAgentButton, { source }),
            );
          }, 200);
          return;
        }
        if (agentRoot) {
          agentRoot.unmount();
          agentRoot = null;
          agentKind = null;
        }
        if (source === drawn && (!isPreview() || preview)) return;
        if (timer) clearTimeout(timer);
        if (isPreview()) {
          timer = setTimeout(() => {
            drawn = source;
            diagram.classList.remove('is-error');
            if (!preview || !diagram.contains(preview.frame)) {
              preview = createPreviewFrame();
              diagram.replaceChildren(preview.frame);
            }
            preview.show(source, editor.view.dom as HTMLElement);
          }, 350);
          return;
        }
        preview = null;
        timer = setTimeout(() => {
          drawn = source;
          void renderMermaid(source).then((result) => {
            if (drawn !== source) return;
            diagram.classList.toggle('is-error', result.error);
            if (result.error) diagram.textContent = result.html;
            else diagram.innerHTML = result.html;
          });
        }, 350);
      };
      toggle.addEventListener('click', (event) => {
        event.preventDefault();
        showCode = !showCode;
        layout();
      });
      diagram.addEventListener('dblclick', () => {
        // in a base there are words to pick and values to change
        if (isBase()) return;
        showCode = true;
        layout();
      });
      dom.addEventListener(SHOW_EVENT, () => {
        showCode = true;
        layout();
      });
      // code and diagram share a row while editing a wide enough block, see blocks.css
      const split = document.createElement('div');
      split.className = 'code-split';
      split.append(pre, diagram);
      dom.append(select, toggle, split);
      // kept out of what the page itself edits, or the words typed in it would land in the page
      const foot = document.createElement('div');
      foot.contentEditable = 'false';
      dom.append(foot);
      const caption = captionUnder(foot, current, getPos, editor);
      layout();
      draw();
      const stopWatching = onThemeChange(() => {
        drawn = '';
        draw();
      });
      let wasPreview = isPreview();
      const ours = (target: EventTarget | globalThis.Node | null) =>
        caption.owns(target) ||
        select.contains(target as globalThis.Node) ||
        toggle.contains(target as globalThis.Node) ||
        diagram.contains(target as globalThis.Node);
      return {
        dom,
        contentDOM: code,
        update(updated) {
          if (updated.type !== current.type) return false;
          current = updated;
          // turning the preview on or off draws the block afresh, a preview starts with its code folded away
          if (isPreview() !== wasPreview) {
            wasPreview = isPreview();
            drawn = '';
            preview = null;
            diagram.replaceChildren();
            showCode = !wasPreview || current.textContent.trim() === '';
          }
          sync();
          layout();
          draw();
          caption.show(current);
          return true;
        },
        stopEvent: (event) => ours(event.target),
        // the toggle switches classes on the block itself, otherwise the editor redraws it and the code folds away again
        ignoreMutation: (mutation) =>
          ours(mutation.target) || (mutation.type === 'attributes' && mutation.target === dom),
        destroy: () => {
          if (timer) clearTimeout(timer);
          if (agentRoot) {
            const root = agentRoot;
            agentRoot = null;
            setTimeout(() => root.unmount(), 0);
          }
          stopWatching();
          editor.off('editable', sync);
          caption.destroy();
        },
      };
    };
  },
}).configure({
  // a block with no language is plain text, never guessed at and coloured as something it is not
  lowlight: { ...lowlight, highlightAuto: (value: string) => lowlight.highlight('plaintext', value) },
  defaultLanguage: null,
  HTMLAttributes: { spellcheck: 'false' },
});

const TONE_LABELS: Record<CalloutTone, TranslationKey> = {
  note: 'editor.note',
  tip: 'editor.tip',
  warning: 'editor.warning',
  danger: 'editor.danger',
};

// callouts keep their obsidian type, an optional title and whether they start folded. the icon sits beside
// the text like notion's and changes the colour when clicked, the title row only shows when there is one
export function calloutNodeView(): NodeViewRenderer {
  return ({ node, getPos, editor }) => {
    let current = node;
    const dom = document.createElement('div');
    dom.className = 'callout';
    const icon = document.createElement('button');
    icon.type = 'button';
    icon.className = 'callout-icon';
    icon.contentEditable = 'false';
    const main = document.createElement('div');
    main.className = 'callout-main';
    const header = document.createElement('div');
    header.className = 'callout-header';
    header.contentEditable = 'false';
    const title = document.createElement('input');
    title.className = 'callout-title';
    title.placeholder = t('editor.addATitle');
    title.setAttribute('aria-label', t('editor.calloutTitle'));
    const fold = document.createElement('button');
    fold.type = 'button';
    fold.className = 'callout-fold';
    header.append(title, fold);
    const body = document.createElement('div');
    body.className = 'callout-body';
    main.append(header, body);
    dom.append(icon, main);
    let shown = '';
    const sync = () => {
      const tone = (CALLOUT_TONES as readonly string[]).includes(String(current.attrs.tone))
        ? (current.attrs.tone as CalloutTone)
        : 'note';
      dom.dataset.tone = tone;
      // a background picked for the callout from Turn into, or none for its tone's own
      const background =
        typeof current.attrs.backgroundColor === 'string' ? current.attrs.backgroundColor : '';
      if (dom.dataset.background !== background) {
        for (const name of [...dom.classList]) if (name.startsWith('block-bg')) dom.classList.remove(name);
        if (background) dom.classList.add('block-bg', `block-bg-${background}`);
        if (background) dom.dataset.background = background;
        else delete dom.dataset.background;
      }
      dom.classList.toggle('is-border', current.attrs.border === true && !background);
      const own = calloutIcon(current.attrs.icon);
      icon.hidden = own === 'none';
      dom.classList.toggle('no-icon', icon.hidden);
      shown =
        typeof own === 'string' && own !== 'none'
          ? own
          : calloutEmoji(String(current.attrs.kind ?? tone), tone);
      icon.replaceChildren(emojiElement(shown));
      icon.title = t('editor.changeIcon');
      icon.setAttribute('aria-label', `${t(TONE_LABELS[tone])}, ${icon.title}`);
      const text = String(current.attrs.title ?? '');
      if (document.activeElement !== title) title.value = text;
      title.readOnly = !editor.isEditable;
      const folded = current.attrs.fold === '-';
      dom.classList.toggle('is-folded', folded);
      fold.hidden = !current.attrs.fold;
      fold.setAttribute('aria-label', folded ? t('common.expand') : t('common.collapse'));
      fold.setAttribute('aria-expanded', String(!folded));
      // an empty title, rather than none, is one being added: its row shows until it is left empty
      header.hidden = current.attrs.title == null && !current.attrs.fold;
    };
    sync();
    editor.on('editable', sync);
    // the icon is picked like a page's, taking it away leaves the callout without one. the colour is in
    // the block's menu
    icon.addEventListener('click', () => {
      if (!editor.isEditable) return;
      openDialog({
        kind: 'emoji',
        title: t('editor.calloutIcon'),
        current: shown,
        onPick: (emoji) => {
          setPreferences({ calloutIcon: emoji ?? 'none' });
          setAttrs(editor.view, getPos, { icon: emoji ?? 'none' });
        },
      });
    });
    title.addEventListener('change', () =>
      setAttrs(editor.view, getPos, { title: title.value.trim() || null }),
    );
    title.addEventListener('blur', () => {
      if (!title.value.trim() && current.attrs.title === '') setAttrs(editor.view, getPos, { title: null });
    });
    title.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        title.blur();
        editor.commands.focus();
      }
    });
    fold.addEventListener('click', () =>
      setAttrs(editor.view, getPos, { fold: current.attrs.fold === '-' ? '+' : '-' }),
    );
    return {
      dom,
      contentDOM: body,
      update(updated) {
        if (updated.type !== current.type) return false;
        current = updated;
        sync();
        return true;
      },
      stopEvent: (event) =>
        header.contains(event.target as globalThis.Node) || icon.contains(event.target as globalThis.Node),
      ignoreMutation: (mutation) =>
        header.contains(mutation.target as globalThis.Node) ||
        icon.contains(mutation.target as globalThis.Node),
      destroy: () => editor.off('editable', sync),
    };
  };
}

const TAG_PATTERN = /(^|[\s(])#([\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)/gu;
const tagKey = new PluginKey<DecorationSet>('tags');

// the tag chips in one block of text
function tagsInBlock(block: PmNode, start: number, out: Decoration[]): void {
  if (block.type.spec.code) return;
  block.descendants((node, offset) => {
    if (
      !node.isText ||
      !node.text ||
      node.marks.some((mark) => mark.type.name === 'code' || mark.type.name === 'link')
    )
      return true;
    const pos = start + 1 + offset;
    for (const match of node.text.matchAll(TAG_PATTERN)) {
      const from = pos + match.index + match[1]!.length;
      const to = from + match[2]!.length + 1;
      out.push(
        Decoration.inline(from, to, { class: `tag-chip ${tagClass(match[2]!)}`, 'data-tag': match[2]! }),
      );
    }
    return true;
  });
}

export function tagDecorations(doc: PmNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    tagsInBlock(node, pos, decorations);
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

// after an edit only the blocks it touched are looked at again, the rest of the chips just move along.
// looking through the whole page on every key made long pages slow to type in
export function updateTagDecorations(tr: Transaction, previous: DecorationSet): DecorationSet {
  const { doc } = tr;
  let set = previous.map(tr.mapping, doc);
  const blocks = new Set<number>();
  const blockAt = (pos: number) => {
    const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
    for (let depth = $pos.depth; depth > 0; depth--)
      if ($pos.node(depth).isTextblock) {
        blocks.add($pos.before(depth));
        return;
      }
  };
  tr.mapping.maps.forEach((map, index) => {
    const after = tr.mapping.slice(index + 1);
    map.forEach((_oldFrom, _oldTo, newFrom, newTo) => {
      const from = after.map(newFrom, -1);
      const to = after.map(newTo, 1);
      blockAt(from);
      blockAt(to);
      if (to > from)
        doc.nodesBetween(from, to, (node, pos) => {
          if (!node.isTextblock) return true;
          blocks.add(pos);
          return false;
        });
    });
  });
  for (const pos of blocks) {
    const block = doc.nodeAt(pos);
    if (!block) continue;
    const end = pos + block.nodeSize;
    set = set.remove(set.find(pos, end));
    const fresh: Decoration[] = [];
    tagsInBlock(block, pos, fresh);
    if (fresh.length) set = set.add(doc, fresh);
  }
  return set;
}

// #tags written in text are shown as chips and open the tag's page when clicked with ctrl or cmd
export function Tags(open: (tag: string) => void) {
  return Extension.create({
    name: 'tags',
    addProseMirrorPlugins() {
      return [
        new Plugin<DecorationSet>({
          key: tagKey,
          state: {
            init: (_config, state) => tagDecorations(state.doc),
            apply: (tr, value, _old, next) =>
              tr.getMeta(tagKey) === 'recolour'
                ? tagDecorations(next.doc)
                : tr.docChanged
                  ? updateTagDecorations(tr, value)
                  : value,
          },
          // a tag given another colour is drawn again in it
          view: (view) => {
            const recolour = () => view.dispatch(view.state.tr.setMeta(tagKey, 'recolour'));
            window.addEventListener('morrow:tag-colors', recolour);
            return { destroy: () => window.removeEventListener('morrow:tag-colors', recolour) };
          },
          props: {
            decorations: (state) => tagKey.getState(state),
            handleClick: (view, _pos, event) => {
              const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('.tag-chip');
              if (!target?.dataset.tag || (view.editable && !(event.ctrlKey || event.metaKey))) return false;
              event.preventDefault();
              open(target.dataset.tag);
              return true;
            },
          },
        }),
      ];
    },
  });
}
