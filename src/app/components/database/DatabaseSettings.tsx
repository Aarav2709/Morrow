import type { DatabaseDef, PageId } from '../../../core/model';
import { t } from '../../i18n';
import { Switch } from '../primitives';
import { updateDatabase } from './data';

// what holds for the whole database, whichever of its views is open
export function DatabaseSettings({ dbId, database }: { dbId: PageId; database: DatabaseDef }) {
  return (
    <>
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
    </>
  );
}
