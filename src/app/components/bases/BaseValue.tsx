// how a value of a base looks: words, a date, links, tags and pictures, or what went wrong working it out
import { TriangleAlert } from 'lucide-react';
import { useMemo } from 'react';
import type { ReactNode } from 'react';
import type { BaseError } from '../../../core/bases/expression';
import {
  dateText,
  display,
  isBlank,
  isDate,
  isFile,
  isImage,
  isLink,
  isProblem,
  isTag,
  isUrl,
} from '../../../core/bases/values';
import type { Value } from '../../../core/bases/values';
import type { Entry } from '../../../core/bases/vault';
import { displayTitle } from '../../../core/model';
import { tagClass, tagColor } from '../../../core/tags';
import { getLocale, t } from '../../i18n';
import { openExternal } from '../../platform/desktop';
import { navigate } from '../../router';
import { useTagColors } from '../../tagColors';
import { formatDay, FormulaCheck, RowTime } from '../database/PropertyValue';
import { FileIcon } from '../FileViewer';
import { FLAT_ICONS } from '../flatIcons';
import { PageIcon } from '../Sidebar';
import { BasePicture } from './BasePicture';
import { readHtml } from './Html';
import { fileProps, pageProps, problemText, useBasePlace } from './place';

export function Problem({ error }: { error: BaseError }) {
  const words = problemText(error);
  return (
    <span className="base-problem" title={words}>
      <TriangleAlert size={13} aria-hidden="true" /> {words}
    </span>
  );
}

// a link to where a value leads, as a chip like the relations of a database
export function Leads({
  to,
  target,
  children,
  plain,
}: {
  to: Entry | null;
  target: string;
  children: ReactNode;
  // a picture or an icon to click, without the look of a chip
  plain?: boolean;
}) {
  const place = useBasePlace();
  const look = plain ? 'base-link' : 'relation-chip';
  if (!to)
    return (
      <span className={`${look} is-missing`} title={t('database.doesNotExist', { target })}>
        {children}
      </span>
    );
  if (to.page)
    return (
      <a
        className={look}
        title={t('database.openTitle', { title: displayTitle(to.page) })}
        {...pageProps(to.page.id)}
      >
        {!plain && <PageIcon page={to.page} />}
        {children}
      </a>
    );
  return (
    <button type="button" className={look} title={to.path} {...fileProps(to.path, place)}>
      {!plain && <FileIcon path={to.path} size={13} aria-hidden="true" />}
      {children}
    </button>
  );
}

function Tag({ name }: { name: string }) {
  useTagColors();
  return (
    <span className={`tag-chip ${tagClass(name)}`}>
      <button
        type="button"
        className="tag-chip-name"
        onClick={(event) => {
          event.stopPropagation();
          navigate({ name: 'tag', tag: name });
        }}
      >
        #{name}
      </button>
    </span>
  );
}

function Html({ html }: { html: string }) {
  const words = useMemo(() => readHtml(html), [html]);
  return <span className="base-html">{words}</span>;
}

function Icon({ name }: { name: string }) {
  const Drawn = FLAT_ICONS[name];
  return Drawn ? (
    <Drawn size={16} strokeWidth={1.75} aria-label={name} />
  ) : (
    <span className="prop-text">{name}</span>
  );
}

export function shownDate(time: number): ReactNode {
  const text = dateText(time);
  return text.length === 10 ? <span className="prop-text">{formatDay(text)}</span> : <RowTime time={time} />;
}

// name is what the value belongs to, for a tick box that says nothing itself
export function BaseValue({ value, name = '' }: { value: Value; name?: string }): ReactNode {
  const { vault } = useBasePlace();
  if (isProblem(value)) return <Problem error={value.problem} />;
  if (isBlank(value)) return null;
  if (typeof value === 'boolean') return <FormulaCheck checked={value} label={name} />;
  if (Array.isArray(value))
    return (
      <span className="base-values">
        {value.map((item, index) =>
          typeof item === 'string' && item ? (
            <span key={index} className={`chip color-${tagColor(item)}`}>
              {item}
            </span>
          ) : (
            <BaseValue key={index} value={item} name={name} />
          ),
        )}
      </span>
    );
  if (value === null || typeof value !== 'object')
    return <span className="prop-text">{display(value, getLocale())}</span>;
  if (isDate(value)) return shownDate(value.date);
  if (isLink(value))
    return (
      <Leads to={vault.at(value)} target={value.target} plain={!!value.shown}>
        {value.shown ? <BaseValue value={value.shown} /> : value.link}
      </Leads>
    );
  if (isFile(value)) {
    const entry = vault.at(value);
    return (
      <Leads to={entry} target={value.file}>
        {entry?.page ? displayTitle(entry.page) : display(value)}
      </Leads>
    );
  }
  if (isUrl(value))
    return (
      <a
        className="base-link"
        href={value.url}
        title={value.url}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          openExternal(value.url);
        }}
      >
        {value.shown ? <BaseValue value={value.shown} /> : value.label.replace(/^https?:\/\//i, '')}
      </a>
    );
  if (isTag(value)) return <Tag name={value.tag} />;
  if (isImage(value)) return <BasePicture value={value} className="base-thumb" />;
  if ('icon' in value) return <Icon name={value.icon} />;
  if ('html' in value) return <Html html={value.html} />;
  if ('object' in value) return <code className="prop-yaml">{display(value, getLocale())}</code>;
  return <span className="prop-text">{display(value, getLocale())}</span>;
}
