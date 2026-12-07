// the icon each kind of property shows beside its name, in a page's properties and in its menus
import {
  AlignLeft,
  ArrowUpRight,
  Calendar,
  CircleChevronDown,
  Hash,
  Link,
  List,
  Paperclip,
  Sigma,
  SquareCheck,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { PropType } from '../../../core/model';

export const PROP_ICONS: Record<PropType, LucideIcon> = {
  text: AlignLeft,
  number: Hash,
  select: CircleChevronDown,
  multiSelect: List,
  date: Calendar,
  checkbox: SquareCheck,
  url: Link,
  files: Paperclip,
  relation: ArrowUpRight,
  formula: Sigma,
};
