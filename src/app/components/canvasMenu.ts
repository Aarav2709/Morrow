// what a right click on a canvas offers: for a card, for the line between two and for the canvas around them
import {
  Copy,
  ExternalLink,
  FileText,
  Group,
  ImageDown,
  Link2,
  Maximize,
  Palette,
  Paperclip,
  Pencil,
  SquareArrowOutUpRight,
  SquareDashedMousePointer,
  StickyNote,
  Trash2,
} from 'lucide-react';
import { CANVAS_COLORS } from '../../core/canvas';
import type { CanvasNode } from '../../core/canvas';
import type { ColorName } from '../../core/model';
import { t } from '../i18n';
import { colorLabel } from '../i18n/labels';
import { openExternal } from '../platform/desktop';
import { openPage, routeHash } from '../router';
import { formatShortcut } from '../keys';
import { toast } from '../ui';
import { fileEntries } from './FileViewer';
import type { MenuEntry } from './Menu';
import { openElsewhereEntries } from './pageMenu';
import { colourSwatch } from './TagColorMenu';

// the six colours of the json canvas format
const PRESETS: Record<(typeof CANVAS_COLORS)[number], ColorName> = {
  '1': 'red',
  '2': 'orange',
  '3': 'yellow',
  '4': 'green',
  '5': 'cyan',
  '6': 'purple',
};

function colourEntry(current: string | undefined, onPick: (color: string | undefined) => void): MenuEntry {
  return {
    label: t('editor.colour'),
    icon: Palette,
    submenu: [
      { label: t('canvas.noColour'), checked: !current, onSelect: () => onPick(undefined) },
      ...CANVAS_COLORS.map((color) => ({
        label: colorLabel(PRESETS[color]),
        icon: colourSwatch(PRESETS[color]),
        checked: current === color,
        onSelect: () => onPick(color),
      })),
    ],
  };
}

const removeEntry = (onRemove: () => void): MenuEntry => ({
  label: t('common.delete'),
  icon: Trash2,
  shortcut: 'Del',
  danger: true,
  onSelect: onRemove,
});

// one card, or every card picked when it is one of several
export function cardEntries(
  node: CanvasNode,
  many: boolean,
  editable: boolean,
  act: {
    write: () => void;
    show: () => void;
    // a page that can't be written in on the canvas, such as a locked one, only opens
    writes: boolean;
    colour: (color: string | undefined) => void;
    duplicate: () => void;
    remove: () => void;
  },
): MenuEntry[] {
  const own: MenuEntry[] = many
    ? []
    : node.type === 'page'
      ? [
          ...(editable && act.writes
            ? [{ label: t('common.edit'), icon: Pencil, shortcut: 'Enter', onSelect: act.write }]
            : []),
          { label: t('common.open'), icon: SquareArrowOutUpRight, onSelect: () => openPage(node.pageId) },
          ...openElsewhereEntries(routeHash({ name: 'page', id: node.pageId, find: null })),
        ]
      : node.type === 'link'
        ? [
            { label: t('editor.openLink'), icon: ExternalLink, onSelect: () => openExternal(node.url) },
            {
              label: t('editor.copyLink'),
              icon: Link2,
              onSelect: () =>
                void navigator.clipboard.writeText(node.url).then(
                  () => toast(t('editor.linkCopied')),
                  () => toast(t('editor.couldNotCopy'), { tone: 'error' }),
                ),
            },
          ]
        : node.type === 'file'
          ? fileEntries(node.file, act.show)
          : editable && node.type === 'text'
            ? [{ label: t('common.edit'), icon: Pencil, shortcut: 'Enter', onSelect: act.write }]
            : editable && node.type === 'group'
              ? [{ label: t('pageMenu.rename'), icon: Pencil, onSelect: act.write }]
              : [];
  if (!editable) return own;
  return [
    ...own,
    ...(own.length > 0 ? [{ separator: true as const }] : []),
    colourEntry(node.color, act.colour),
    { label: t('pageMenu.duplicate'), icon: Copy, onSelect: act.duplicate },
    { separator: true },
    removeEntry(act.remove),
  ];
}

export function lineEntries(
  color: string | undefined,
  act: { write: () => void; colour: (color: string | undefined) => void; remove: () => void },
): MenuEntry[] {
  return [
    { label: t('canvas.label'), icon: Pencil, onSelect: act.write },
    colourEntry(color, act.colour),
    { separator: true },
    removeEntry(act.remove),
  ];
}

// the canvas itself. what is added goes where the click was
export function canvasEntries(
  editable: boolean,
  handwriting: boolean,
  empty: boolean,
  act: {
    card: () => void;
    files: () => void;
    page: () => void;
    group: () => void;
    pickAll: () => void;
    fit: () => void;
    saveImage: () => void;
  },
): MenuEntry[] {
  return [
    ...(editable
      ? [
          { label: t('canvas.addACard'), icon: StickyNote, onSelect: act.card },
          { label: t('files.addFiles'), icon: Paperclip, onSelect: act.files },
          ...(handwriting
            ? []
            : [
                { label: t('canvas.addAPage'), icon: FileText, onSelect: act.page },
                { label: t('canvas.addAGroup'), icon: Group, onSelect: act.group },
              ]),
          { separator: true as const },
        ]
      : []),
    ...(empty
      ? []
      : [
          {
            label: t('editor.selectAll'),
            icon: SquareDashedMousePointer,
            shortcut: formatShortcut('Mod+A'),
            onSelect: act.pickAll,
          },
        ]),
    { label: t('canvas.fitEverythingInView'), icon: Maximize, onSelect: act.fit },
    { label: t('canvas.saveImage'), icon: ImageDown, onSelect: act.saveImage },
  ];
}
