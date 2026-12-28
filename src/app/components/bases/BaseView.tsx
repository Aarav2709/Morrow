// a base with all its views, on a page of its own or in a note
import { Globe } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { PropertyId } from '../../../core/bases/definition';
import { editBase } from '../../../core/bases/edit';
import type { BaseText, ViewText } from '../../../core/bases/edit';
import { BaseError } from '../../../core/bases/expression';
import { pictureOf } from '../../../core/bases/pictures';
import type { Base, BaseGroup, BaseRow, BaseView as ShownView } from '../../../core/bases/run';
import type { PageId } from '../../../core/model';
import { t, tp } from '../../i18n';
import { toast } from '../../ui';
import { BaseBoard, BaseCards } from './BaseCards';
import { BaseGroups, MoreRows } from './BaseGroups';
import { BaseList } from './BaseList';
import { BaseTable } from './BaseTable';
import { Problem } from './BaseValue';
import { labelOf, VIEW_ICONS } from './labels';
import { BaseContext, problemText } from './place';
import { useBase } from './useBase';

export type BaseEdit = (change: (view: ViewText, base: BaseText) => unknown) => void;

export interface ViewProps {
  base: Base;
  view: ShownView;
  // the rows to draw, and all of them for what is worked out over them
  rows: BaseRow[];
  all: BaseRow[];
  // changes the base itself, null where that can't be done
  edit: BaseEdit | null;
  // a click on the name of a column
  onColumn?: ((id: PropertyId, anchor: HTMLElement) => void) | null;
  // makes a page that fits the view, and the group it is made in
  onNew?: ((group?: BaseGroup) => void) | null;
}

const choiceKey = (place: string) => `morrow.view.${place}`;

function readChoice(place: string | undefined): string | null {
  try {
    return place ? localStorage.getItem(choiceKey(place)) : null;
  } catch {
    return null;
  }
}

const isSame = (a: string, b: string | null) => a.toLowerCase() === b?.toLowerCase();

const DRAWN = { table: BaseTable, cards: BaseCards, list: BaseList };

export function BaseView({
  source,
  self,
  editable,
  onChange,
  only = null,
  place,
  onWrite,
}: {
  // the yaml
  source: string;
  // the page it is on, which its formulas call this
  self: PageId | null;
  // its pages can be changed
  editable: boolean;
  // set when the base itself can be changed too
  onChange?: (source: string) => void;
  // the name of a view that is shown alone
  only?: string | null;
  // what the picked view and folded groups are remembered by
  place?: string;
  // shows the text of the base to write in
  onWrite?: () => void;
}) {
  const own = useId();
  const { base, vault, error } = useBase(source, self);
  const [chosen, setChosen] = useState(() => readChoice(place));
  const [web, setWeb] = useState(false);
  const views = base?.definition.views ?? [];
  const index = Math.max(
    0,
    views.findIndex((candidate) => isSame(candidate.name, only ?? chosen)),
  );
  const view = useMemo(() => {
    if (!base) return null;
    const shown = base.view(index);
    // the names of columns in the reader's language
    return {
      ...shown,
      columns: shown.columns.map(({ id }) => ({ id, label: labelOf(id, base.definition) })),
    };
  }, [base, index]);
  const context = useMemo(
    () => ({
      vault,
      editable,
      files: (view?.rows ?? []).flatMap((row) => (row.pageId ? [] : [row.path])),
      web,
    }),
    [vault, editable, view, web],
  );
  // how many of its pictures would have to be fetched from the web
  const remote = useMemo(() => {
    const image = view?.definition.image;
    if (!view || !image || (view.definition.type !== 'cards' && view.definition.type !== 'kanban')) return 0;
    return view.rows.filter((row) => {
      const picture = pictureOf(row.value(image), vault);
      return picture !== null && 'url' in picture;
    }).length;
  }, [view, vault]);

  if (!base || !view)
    return (
      <section className="database base" aria-label={t('bases.title')}>
        <div className="base-problems" role="alert">
          {error && <Problem error={error} />}
          {onWrite && (
            <button type="button" className="button small" onClick={onWrite}>
              {t('bases.editText')}
            </button>
          )}
        </div>
      </section>
    );

  const choose = (name: string) => {
    setChosen(name);
    try {
      if (place) localStorage.setItem(choiceKey(place), name);
    } catch {
      // only remembered for convenience
    }
  };
  const edit: BaseEdit | null = onChange
    ? (change) => {
        try {
          onChange(editBase(source, (text) => change(text.view(index), text)));
        } catch (problem) {
          if (!(problem instanceof BaseError)) throw problem;
          toast(problemText(problem), { tone: 'error' });
        }
      }
    : null;
  const { type, asked, name } = view.definition;
  const viewPlace = `${place ?? own}/${name}`;
  const draw = (rows: BaseRow[], all: BaseRow[]): ReactNode => {
    const Drawn = DRAWN[type === 'kanban' ? 'cards' : type];
    return <Drawn base={base} view={view} rows={rows} all={all} edit={edit} />;
  };
  return (
    <BaseContext value={context}>
      <section className="database base" aria-label={t('bases.title')}>
        <div className="db-bar">
          <div className="db-tabs" role="tablist" aria-label={t('database.views')}>
            {(only ? [view.definition] : views).map((candidate, at) => {
              const Icon = VIEW_ICONS[candidate.type];
              const active = only ? true : at === index;
              return (
                <button
                  key={`${at}/${candidate.name}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`db-tab${active ? ' is-active' : ''}`}
                  onClick={() => choose(candidate.name)}
                >
                  <Icon size={14} /> {candidate.name}
                </button>
              );
            })}
          </div>
        </div>
        {asked !== type && <p className="muted small base-note">{t('bases.otherView', { type: asked })}</p>}
        {remote > 0 && !web && (
          <p className="muted small base-note">
            <Globe size={13} aria-hidden="true" /> {tp('bases.webPictures', remote)}{' '}
            <button type="button" className="link-button small" onClick={() => setWeb(true)}>
              {t('bases.loadPictures')}
            </button>
          </p>
        )}
        {view.error ? (
          <div className="base-problems" role="alert">
            <Problem error={view.error} />
            {onWrite && (
              <button type="button" className="button small" onClick={onWrite}>
                {t('bases.editText')}
              </button>
            )}
          </div>
        ) : type === 'kanban' ? (
          <BaseBoard base={base} view={view} rows={view.rows} all={view.rows} edit={edit} />
        ) : view.rows.length === 0 && type !== 'table' ? (
          <p className="muted db-hint">{t('bases.nothing')}</p>
        ) : view.groups ? (
          <BaseGroups key={viewPlace} view={view} place={viewPlace}>
            {(rows, group) => draw(rows, group.rows)}
          </BaseGroups>
        ) : (
          <MoreRows key={viewPlace} rows={view.rows}>
            {(rows) => draw(rows, view.rows)}
          </MoreRows>
        )}
        {!view.error && (
          <p className="db-count muted small">
            {view.rows.length === view.found
              ? tp('database.rows', view.found)
              : t('database.rowsOf', { count: view.rows.length, total: view.found })}
          </p>
        )}
      </section>
    </BaseContext>
  );
}
