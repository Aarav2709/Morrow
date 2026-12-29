// a base's rows as cards: side by side in a grid, or on a board with a column for each group
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { readPropertyId } from '../../../core/bases/definition';
import type { PropertyId } from '../../../core/bases/definition';
import type { BaseColumn, BaseGroup, BaseRow } from '../../../core/bases/run';
import { isBlank, isProblem } from '../../../core/bases/values';
import type { Value } from '../../../core/bases/values';
import { rowProperty, setByName, writtenValue } from '../../../core/bases/write';
import { fileName } from '../../../core/database';
import { COMPUTED_TYPES, displayTitle } from '../../../core/model';
import type { PageId } from '../../../core/model';
import { t } from '../../i18n';
import { newId } from '../../platform/files';
import { getState, runAll } from '../../workspace';
import { PageIcon } from '../Sidebar';
import { holdsProperties, isName, ShownValue } from './BaseCell';
import { BasePicture } from './BasePicture';
import { groupColour, GroupName, MoreRows } from './BaseGroups';
import type { ViewProps } from './BaseView';
import { labelOf } from './labels';
import { fileProps, pageProps, useBasePlace } from './place';

function Card({ row, columns, image }: { row: BaseRow; columns: BaseColumn[]; image: PropertyId | null }) {
  const place = useBasePlace();
  const page = row.pageId ? place.vault.state.pages[row.pageId] : undefined;
  const name = page ? displayTitle(page) : fileName(row.path);
  // the first property is what the card is called, its name when it has nothing there
  const [first, ...rest] = columns;
  const named = !first || isName(first.id) || isBlank(row.value(first.id));
  const filled = (id: PropertyId) => {
    const value = row.value(id);
    return isProblem(value) || !isBlank(value);
  };
  return (
    <article className="db-card base-card">
      {/* over the whole card, under the links in it */}
      {page ? (
        <a className="base-card-open" aria-label={name} {...pageProps(page.id)} />
      ) : (
        <button type="button" className="base-card-open" aria-label={name} {...fileProps(row.path, place)} />
      )}
      {image && <BasePicture value={row.value(image)} className="db-cover" />}
      <span className="db-card-title">
        {named ? (
          <>
            {page?.icon && (
              <span className="db-card-icon">
                <PageIcon page={page} />
              </span>
            )}
            {name}
          </>
        ) : (
          <ShownValue row={row} id={first.id} label={first.label} />
        )}
      </span>
      {rest
        .filter(({ id }) => filled(id))
        .map(({ id, label }) => (
          <span key={id} className="base-card-prop">
            <span className="base-card-label">{label}</span>
            {isName(id) ? (
              <span className="prop-text">{name}</span>
            ) : (
              <ShownValue row={row} id={id} label={label} />
            )}
          </span>
        ))}
    </article>
  );
}

// how a view asks its cards to look, as the styles of a gallery take it
function cardLook({ definition }: ViewProps['view']) {
  return {
    className: `has-shape${definition.imageFit === 'contain' ? ' is-whole' : ''}`,
    style: {
      '--card': `${definition.cardSize}px`,
      '--shape': String(1 / definition.imageRatio),
    } as React.CSSProperties,
  };
}

export function BaseCards({ view, rows }: ViewProps) {
  const { className, style } = cardLook(view);
  return (
    <div className={`db-gallery base-cards ${className}`} style={style}>
      {rows.map((row) => (
        <Card key={row.key} row={row} columns={view.columns} image={view.definition.image} />
      ))}
    </div>
  );
}

const DRAG = 'application/x-morrow-base-row';

const give = (id: PageId, name: string, value: Value) =>
  runAll(setByName(getState(), id, { [name]: writtenValue(value) }, Date.now(), newId));

export function BaseBoard({ base, view, onNew }: ViewProps) {
  const { editable } = useBasePlace();
  const [over, setOver] = useState<string | null>(null);
  const { groups, definition } = view;
  const by = definition.groupBy?.property;
  if (!groups || !by) return <p className="muted db-hint">{t('bases.boardHint')}</p>;
  const { source, name } = readPropertyId(by);
  const label = labelOf(by, base.definition);
  const columns = view.columns.filter((column) => column.id !== by);
  // a card that is dragged to another column takes on what its cards have in common
  const canMove = (id: PageId | null): id is PageId => {
    if (!editable || source !== 'note' || !id || !holdsProperties(getState().pages[id])) return false;
    const row = rowProperty(getState(), id, name);
    return !row || !COMPUTED_TYPES.has(row.prop.type);
  };
  const move = (id: PageId, group: BaseGroup) => {
    if (group.rows.some((row) => row.pageId === id) || !canMove(id)) return;
    give(id, name, group.value);
  };
  const { className, style } = cardLook(view);
  return (
    <div
      className={`db-board base-board ${className}`}
      style={{ ...style, '--column': `${definition.columnWidth}px` } as React.CSSProperties}
    >
      {groups.map((group) => (
        <section
          key={group.key}
          className={`db-column color-${groupColour(group.value)}${over === group.key ? ' is-over' : ''}`}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes(DRAG)) return;
            event.preventDefault();
            setOver(group.key);
          }}
          onDragLeave={() => setOver((current) => (current === group.key ? null : current))}
          onDrop={(event) => {
            setOver(null);
            const id = event.dataTransfer.getData(DRAG);
            if (!id) return;
            event.preventDefault();
            move(id, group);
          }}
        >
          <header className="db-column-head">
            <span className="db-column-dot" aria-hidden="true" />
            <GroupName value={group.value} label={label} />
            <span className="db-group-calc">{group.rows.length}</span>
          </header>
          <MoreRows rows={group.rows}>
            {(shown) =>
              shown.map((row) => (
                <div
                  key={row.key}
                  draggable={canMove(row.pageId)}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(DRAG, row.pageId ?? '');
                    event.dataTransfer.effectAllowed = 'move';
                  }}
                >
                  <Card row={row} columns={columns} image={definition.image} />
                </div>
              ))
            }
          </MoreRows>
          {onNew && (
            <button type="button" className="db-new-row" onClick={() => onNew(group)}>
              <Plus size={13} /> {t('database.new')}
            </button>
          )}
        </section>
      ))}
    </div>
  );
}
