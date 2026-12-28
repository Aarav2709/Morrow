// a base's rows as a list in words, one after another the way they would stand in a note
import { Fragment } from 'react';
import type { BaseColumn, BaseRow } from '../../../core/bases/run';
import { isBlank, isProblem } from '../../../core/bases/values';
import { fileName } from '../../../core/database';
import { displayTitle } from '../../../core/model';
import { isName, ShownValue } from './BaseCell';
import type { ViewProps } from './BaseView';
import { fileProps, pageProps, useBasePlace } from './place';

function Part({ row, column: { id, label } }: { row: BaseRow; column: BaseColumn }) {
  const place = useBasePlace();
  if (!isName(id)) return <ShownValue row={row} id={id} label={label} />;
  const page = row.pageId ? place.vault.state.pages[row.pageId] : undefined;
  return page ? (
    <a className="base-link" {...pageProps(page.id)}>
      {displayTitle(page)}
    </a>
  ) : (
    <button type="button" className="base-link" title={row.path} {...fileProps(row.path, place)}>
      {fileName(row.path)}
    </button>
  );
}

export function BaseList({ view, rows }: ViewProps) {
  const { markers, nested, separator } = view.definition;
  const List = markers === 'number' ? 'ol' : 'ul';
  return (
    <List className={`base-list is-${markers}`}>
      {rows.map((row) => {
        const filled = view.columns.filter(({ id }) => {
          const value = isName(id) || row.value(id);
          return value === true || isProblem(value) || !isBlank(value);
        });
        const [first, ...rest] = filled;
        const beside = nested ? filled.slice(0, 1) : filled;
        return (
          <li key={row.key}>
            {!first && <Part row={row} column={{ id: 'file.name', label: '' }} />}
            {beside.map((column, index) => (
              <Fragment key={column.id}>
                {index > 0 && <span className="base-separator">{separator}</span>}
                <Part row={row} column={column} />
              </Fragment>
            ))}
            {nested && rest.length > 0 && (
              <ul className="base-list is-bullet">
                {rest.map((column) => (
                  <li key={column.id}>
                    <span className="base-separator">{column.label}: </span>
                    <Part row={row} column={column} />
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </List>
  );
}
