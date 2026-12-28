// a base's rows as a table, with what its columns add up to at the foot
import { useState } from 'react';
import { propertyId } from '../../../core/bases/definition';
import type { PropertyId } from '../../../core/bases/definition';
import { isTotal, totalsFor } from '../../../core/bases/totals';
import type { TotalName } from '../../../core/bases/totals';
import { moveKey } from '../../../core/database';
import { t } from '../../i18n';
import { useWorkspace } from '../../workspace';
import { ColumnResizer } from '../database/DatabaseView';
import { Menu } from '../Menu';
import { BaseCell, isName } from './BaseCell';
import { BaseValue } from './BaseValue';
import type { ViewProps } from './BaseView';

const WIDTH = 180;
const NAME_WIDTH = 260;

const TOTAL_WORDS = {
  Average: 'database.totals.average',
  Min: 'database.totals.min',
  Max: 'database.totals.max',
  Sum: 'database.totals.sum',
  Range: 'database.totals.range',
  Median: 'database.totals.median',
  Stddev: 'bases.stddev',
  Earliest: 'database.dateTotals.min',
  Latest: 'database.dateTotals.max',
  Checked: 'database.checked',
  Unchecked: 'database.unchecked',
  Empty: 'database.totals.empty',
  Filled: 'database.totals.filled',
  Unique: 'bases.unique',
} as const satisfies Record<TotalName, string>;

const totalWord = (name: string) => (isTotal(name) ? t(TOTAL_WORDS[name]) : name);

// what a column works out over all rows of the table or its group, picked from a menu
function Total({ base, view, all, edit, id }: Omit<ViewProps, 'rows'> & { id: PropertyId }) {
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const picked = view.definition.summaries[id];
  const values = () => all.map((row) => row.value(id));
  const set = (name: string | undefined) => edit?.((text) => text.setFor('summaries', id, name));
  const pick = (name: string) => ({
    label: totalWord(name),
    checked: picked === name,
    onSelect: () => set(name),
  });
  return (
    <>
      <button
        type="button"
        className={`db-total${picked ? ' is-set' : ''}`}
        disabled={!edit}
        onClick={(event) => setMenu(event.currentTarget)}
      >
        {picked ? (
          <>
            <span className="db-total-kind">{totalWord(picked)}</span>{' '}
            <BaseValue value={base.total(picked, values())} name={totalWord(picked)} />
          </>
        ) : (
          <span className="db-total-pick">{t('database.calculate')}</span>
        )}
      </button>
      {menu && (
        <Menu
          anchor={menu}
          label={t('database.calculate')}
          onClose={() => setMenu(null)}
          entries={[
            { label: t('database.totals.none'), checked: !picked, onSelect: () => set(undefined) },
            { separator: true },
            ...totalsFor(values()).map(pick),
            ...Object.keys(base.definition.summaries).map(pick),
          ]}
        />
      )}
    </>
  );
}

export function BaseTable({ base, view, rows, all, edit, onColumn }: ViewProps) {
  const { pages } = useWorkspace();
  const { columns, definition } = view;
  // the width being dragged, written down once the drag ends
  const [dragging, setDragging] = useState<{ id: string; width: number } | null>(null);
  const [moving, setMoving] = useState<PropertyId | null>(null);
  const widthOf = (id: PropertyId) =>
    dragging?.id === id
      ? dragging.width
      : (definition.widths[propertyId(id)] ?? (isName(id) ? NAME_WIDTH : WIDTH));
  const saveWidth = (id: PropertyId, width: number | undefined) => {
    setDragging(null);
    edit?.((text) => text.setFor('columnSize', id, width && Math.round(width)));
  };
  const wrap = definition.rowHeight !== 'short';
  const totals = Object.keys(definition.summaries).some((id) => columns.some((column) => column.id === id));
  return (
    <div className="db-table-wrap">
      <table
        className={`db-table base-table is-filled is-${definition.rowHeight}`}
        style={{ width: columns.reduce((sum, { id }) => sum + widthOf(id), 0) }}
      >
        <colgroup>
          {columns.map(({ id }) => (
            <col key={id} style={{ width: widthOf(id) }} />
          ))}
          {/* takes whatever room is left, so the others keep their width */}
          <col />
        </colgroup>
        <thead>
          <tr>
            {columns.map(({ id, label }) => (
              <th
                key={id}
                scope="col"
                className={moving === id ? 'is-moving' : undefined}
                // a column is dragged by its header to another place
                draggable={!!edit}
                onDragStart={(event) => {
                  if ((event.target as HTMLElement).closest('.db-resize')) return event.preventDefault();
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/x-morrow-column', id);
                  setMoving(id);
                }}
                onDragEnd={() => setMoving(null)}
                onDragOver={(event) => moving && event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  if (moving && moving !== id)
                    edit?.((text) =>
                      text.setOrder(
                        moveKey(
                          columns.map((column) => column.id),
                          moving,
                          id,
                        ),
                      ),
                    );
                  setMoving(null);
                }}
              >
                <button
                  type="button"
                  className="db-header"
                  disabled={!onColumn}
                  aria-haspopup={onColumn ? 'menu' : undefined}
                  onClick={(event) => onColumn?.(id, event.currentTarget)}
                >
                  {label}
                </button>
                {edit && (
                  <ColumnResizer
                    width={widthOf(id)}
                    onResize={(width) => setDragging({ id, width })}
                    onDone={(width) => saveWidth(id, width)}
                    onReset={() => saveWidth(id, undefined)}
                  />
                )}
              </th>
            ))}
            <th aria-hidden="true" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              {columns.map(({ id, label }) => (
                <td key={id}>
                  <BaseCell
                    row={row}
                    page={row.pageId ? pages[row.pageId] : undefined}
                    id={id}
                    label={label}
                    wrap={wrap}
                  />
                </td>
              ))}
              <td />
            </tr>
          ))}
        </tbody>
        {(edit || totals) && all.length > 0 && (
          <tfoot>
            <tr className="db-totals">
              {columns.map(({ id }) => (
                <td key={id}>
                  <Total base={base} view={view} all={all} edit={edit} onColumn={null} id={id} />
                </td>
              ))}
              <td />
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
