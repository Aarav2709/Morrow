import { FileUp } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  CSV_TYPES,
  columnName,
  csvFillable,
  matchRows,
  pickTarget,
  splitCsv,
  suggestMapping,
  titleColumnOf,
  unreadableCells,
} from '../../../core/csvMerge';
import type { CsvTarget } from '../../../core/csvMerge';
import { inferType, rowsOf } from '../../../core/database';
import { displayTitle } from '../../../core/model';
import type { DatabaseDef, PageId, PropType } from '../../../core/model';
import { t } from '../../i18n';
import { propLabel } from '../../i18n/labels';
import { besidePage, importCsvAsDatabase, mergeCsvIntoDatabase, takesCsv } from '../../operations';
import { closeDialog } from '../../ui';
import type { CsvPlace } from '../../ui';
import { useWorkspace } from '../../workspace';
import { Dialog, Switch } from '../primitives';
import { Select } from '../Select';
import type { SelectOption } from '../Select';

// how many filled cells of a column are shown beside it, so it can be told what it holds
const SAMPLES = 3;

// a target as the value of a dropdown, a property by its id
function targetKey(target: CsvTarget): string {
  return target.kind === 'prop' ? `prop:${target.id}` : target.kind;
}

// every column of a csv and where it goes, picked before its rows join a database or become one of their own
export function CsvDialog({
  fileName,
  lines,
  dropped,
  into,
}: {
  fileName: string;
  lines: string[][];
  dropped: number;
  into: CsvPlace;
}) {
  const state = useWorkspace();
  const page = into.pageId ? state.pages[into.pageId] : undefined;
  const [here, setHere] = useState(into.here);
  // a file of a single line has no names above it
  const [headed, setHeaded] = useState(lines.length > 1);
  const { header, rows } = useMemo(() => splitCsv(lines, headed), [lines, headed]);
  const databaseOf = (inPage: boolean): DatabaseDef | null =>
    inPage && page?.kind === 'database' ? page.database : null;
  const database = databaseOf(here);
  const dbId: PageId | null = database ? into.pageId : null;
  const [picked, setPicked] = useState<CsvTarget[]>(() => suggestMapping(database, header, rows));
  // other names, or another database for the columns to go into, and every column is matched again
  const start = (inPage: boolean, withNames: boolean) => {
    setHere(inPage);
    setHeaded(withNames);
    const next = splitCsv(lines, withNames);
    setPicked(suggestMapping(databaseOf(inPage), next.header, next.rows));
  };
  const [matchByName, setMatchByName] = useState(false);
  const [title, setTitle] = useState(fileName.replace(/\.csv$/i, ''));
  // a property deleted while the dialog is open takes nothing
  const mapping = useMemo(
    () =>
      picked.map((target): CsvTarget =>
        target.kind === 'prop' && !database?.properties.some((prop) => prop.id === target.id)
          ? { kind: 'skip' }
          : target,
      ),
    [picked, database],
  );
  const unreadable = useMemo(() => unreadableCells(database, rows, mapping), [database, rows, mapping]);
  const titleColumn = titleColumnOf(mapping);
  const updating = useMemo(() => {
    if (!dbId || !matchByName || titleColumn < 0) return 0;
    const titles = rows.map((row) => row[titleColumn] ?? '');
    return matchRows(rowsOf(state, dbId), titles).filter(Boolean).length;
  }, [state, dbId, matchByName, titleColumn, rows]);
  // the page went away or was locked while this was open
  if (here && !takesCsv(page)) return null;
  const beside = besidePage(state.pages, into.pageId);
  const places: Array<SelectOption<'here' | 'new'>> = [
    ...(page && takesCsv(page)
      ? [
          {
            value: 'here' as const,
            label: displayTitle(page),
            detail: t(page.kind === 'database' ? 'csvImport.inDatabase' : 'csvImport.onPage'),
          },
        ]
      : []),
    {
      value: 'new',
      label: t('csvImport.newPage'),
      detail: beside
        ? t('csvImport.newPageIn', { page: displayTitle(state.pages[beside]) })
        : t('csvImport.newPageTop'),
    },
  ];

  const targets: Array<SelectOption<string>> = [
    { value: 'title', label: t('csvImport.asName') },
    ...(database?.properties ?? [])
      .filter(csvFillable)
      .map((prop) => ({ value: `prop:${prop.id}`, label: prop.name, detail: propLabel(prop.type) })),
    { value: 'new', label: t('csvImport.newProperty') },
    { value: 'skip', label: t('csvImport.skip') },
  ];
  const pick = (column: number, target: CsvTarget) =>
    setPicked(pickTarget(mapping, column, target, database, header, rows));
  const pickKey = (column: number, key: string) => {
    // picking what is already picked keeps a new property's name and type as they were typed
    if (key === targetKey(mapping[column] ?? { kind: 'skip' })) return;
    if (key === 'title' || key === 'skip') pick(column, { kind: key });
    else if (key.startsWith('prop:')) pick(column, { kind: 'prop', id: key.slice(5) });
    else {
      // a column made a new property starts as the type its values look like
      const type = inferType(rows.map((row) => row[column] ?? ''));
      pick(column, { kind: 'new', name: columnName(header, column), type });
    }
  };
  const submit = () => {
    const done = dbId
      ? mergeCsvIntoDatabase(dbId, header, rows, mapping, matchByName)
      : importCsvAsDatabase(
          here && into.pageId ? { on: into.pageId } : { parentId: beside },
          title.trim() || fileName,
          header,
          rows,
          mapping,
        ) !== null;
    if (done) closeDialog();
  };

  return (
    <Dialog
      title={t('csvImport.title', { file: fileName })}
      size="large"
      onClose={closeDialog}
      footer={
        <>
          <span className="csv-summary muted small">
            {t('csvImport.toAdd', { count: rows.length - updating })}
            {updating > 0 && ` · ${t('csvImport.toUpdate', { count: updating })}`}
          </span>
          <button type="button" className="button" onClick={closeDialog}>
            {t('common.cancel')}
          </button>
          <button type="button" className="button primary" data-autofocus onClick={submit}>
            <FileUp size={14} /> {t('csvImport.import')}
          </button>
        </>
      }
    >
      <div className="csv-dialog">
        <div className="csv-place">
          <div className="field">
            <span>{t('csvImport.location')}</span>
            <Select<'here' | 'new'>
              label={t('csvImport.location')}
              value={here ? 'here' : 'new'}
              options={places}
              onChange={(value) => start(value === 'here', headed)}
            />
          </div>
          {!dbId && (
            <label className="field">
              <span>{t('csvImport.databaseName')}</span>
              <input
                className="text-input"
                type="text"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
          )}
        </div>
        <div className="csv-step">
          <h3>{t('csvImport.map')}</h3>
          <label className="field-inline">
            <Switch
              label={t('csvImport.firstRow')}
              checked={headed}
              onChange={(value) => start(here, value)}
            />
            <span>{t('csvImport.firstRow')}</span>
          </label>
        </div>
        <p className="muted small">{t('csvImport.intro')}</p>
        {dropped > 0 && (
          <p className="field-error">{t('csvImport.dropped', { count: rows.length, dropped })}</p>
        )}
        <div className="csv-map" role="table" aria-label={t('csvImport.columns')}>
          <div className="csv-map-row csv-map-head" role="row">
            <span role="columnheader">{t('csvImport.column')}</span>
            <span role="columnheader">{t('csvImport.goesTo')}</span>
          </div>
          {header.map((_name, column) => {
            const target = mapping[column] ?? { kind: 'skip' };
            const samples = rows
              .map((row) => (row[column] ?? '').trim())
              .filter(Boolean)
              .slice(0, SAMPLES);
            const type: PropType | undefined =
              target.kind === 'new'
                ? target.type
                : target.kind === 'prop'
                  ? database?.properties.find((prop) => prop.id === target.id)?.type
                  : undefined;
            const name = columnName(header, column);
            return (
              <div key={column} className="csv-map-row" role="row">
                <div className="csv-map-column" role="cell">
                  <strong>{name}</strong>
                  <span className="muted small">
                    {samples.length ? samples.join(', ') : t('csvImport.emptyColumn')}
                  </span>
                </div>
                <div className="csv-map-target" role="cell">
                  <Select<string>
                    label={t('csvImport.goesToAria', { column: name })}
                    value={targetKey(target)}
                    options={targets}
                    onChange={(key) => pickKey(column, key)}
                  />
                  {target.kind === 'new' && (
                    <div className="csv-map-new">
                      <input
                        className="text-input small"
                        type="text"
                        aria-label={t('csvImport.propertyName')}
                        placeholder={t('csvImport.propertyName')}
                        value={target.name}
                        onChange={(event) => pick(column, { ...target, name: event.target.value })}
                      />
                      <Select<PropType>
                        label={t('database.type')}
                        value={target.type}
                        options={(CSV_TYPES.includes(target.type)
                          ? CSV_TYPES
                          : [...CSV_TYPES, target.type]
                        ).map((item) => ({ value: item, label: propLabel(item) }))}
                        onChange={(next) => pick(column, { ...target, type: next })}
                      />
                    </div>
                  )}
                  {type && unreadable[column]! > 0 && (
                    <span className="field-error">
                      {t('csvImport.unreadable', { count: unreadable[column]!, type: propLabel(type) })}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        {titleColumn < 0 && <p className="muted small">{t('csvImport.noName')}</p>}
        {dbId && (
          <label className="field-inline csv-match">
            <Switch label={t('csvImport.matchByName')} checked={matchByName} onChange={setMatchByName} />
            <span>
              {t('csvImport.matchByName')}
              <span className="muted small"> {t('csvImport.matchHelp')}</span>
            </span>
          </label>
        )}
      </div>
    </Dialog>
  );
}
