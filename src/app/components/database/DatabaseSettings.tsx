import { displayTitle, OPEN_ROWS_IN } from '../../../core/model';
import type { DatabaseDef, OpenRowsIn, PageId } from '../../../core/model';
import { t } from '../../i18n';
import { Switch } from '../primitives';
import { useWorkspace } from '../../workspace';
import { updateDatabase } from './data';
import { RowLayout } from './RowLayout';
import { mergeable, mergeDatabase } from './sources';

// what holds for the whole database, whichever of its views is open
export function DatabaseSettings({ dbId, database }: { dbId: PageId; database: DatabaseDef }) {
  const others = mergeable(useWorkspace(), dbId);
  return (
    <>
      <label className="field-inline db-setting-place">
        <span>{t('database.openIn')}</span>
        <select
          className="text-input small"
          value={database.openIn ?? 'page'}
          onChange={(event) => {
            const openIn = OPEN_ROWS_IN.find((place) => place === event.target.value);
            updateDatabase(dbId, ({ openIn: _old, ...rest }) => (openIn ? { ...rest, openIn } : rest));
          }}
        >
          {(['page', ...OPEN_ROWS_IN] as Array<'page' | OpenRowsIn>).map((place) => (
            <option key={place} value={place}>
              {t(`database.openInPlaces.${place}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="field-inline">
        <span>{t('database.uniqueNames')}</span>
        <Switch
          label={t('database.uniqueNames')}
          checked={database.uniqueNames === true}
          onChange={(uniqueNames) =>
            updateDatabase(dbId, (current) => {
              const { uniqueNames: _old, ...rest } = current;
              return uniqueNames ? { ...rest, uniqueNames: true } : rest;
            })
          }
        />
      </label>
      <p className="muted small db-setting-help">{t('database.uniqueNamesHelp')}</p>
      <details className="db-setting-layout">
        <summary>{t('database.layout')}</summary>
        <RowLayout dbId={dbId} database={database} />
      </details>
      {others.length > 0 && (
        <>
          <label className="field-inline db-setting-place">
            <span>{t('database.mergeIn')}</span>
            <select
              className="text-input small"
              value=""
              onChange={(event) => mergeDatabase(dbId, event.target.value)}
            >
              <option value="">{t('database.choose')}</option>
              {others.map((page) => (
                <option key={page.id} value={page.id}>
                  {displayTitle(page)}
                </option>
              ))}
            </select>
          </label>
          <p className="muted small db-setting-help">{t('database.mergeInHelp')}</p>
        </>
      )}
    </>
  );
}
