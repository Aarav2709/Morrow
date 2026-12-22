import { ROW_PLACES } from '../../../core/model';
import type { DatabaseDef, PageId, RowPlace } from '../../../core/model';
import { t } from '../../i18n';
import { updateDatabase } from './data';
import { PROP_ICONS } from './propIcons';

// where each property shows on the pages of a database's rows, the same for all of them
export function RowLayout({ dbId, database }: { dbId: PageId; database: DatabaseDef }) {
  const place = (propId: string, to: string) =>
    updateDatabase(dbId, (current) => {
      const { layout, ...rest } = current;
      const { [propId]: _old, ...others } = layout ?? {};
      const picked = ROW_PLACES.find((item) => item === to);
      const next = picked ? { ...others, [propId]: picked } : others;
      return Object.keys(next).length ? { ...rest, layout: next } : rest;
    });
  if (!database.properties.length) return <p className="muted small">{t('database.layoutNone')}</p>;
  return (
    <div className="db-row-layout">
      <p className="muted small db-setting-help">{t('database.layoutHelp')}</p>
      {database.properties.map((prop) => {
        const Icon = PROP_ICONS[prop.type];
        return (
          <label key={prop.id} className="field-inline db-setting-place">
            <span className="db-row-layout-name">
              <Icon size={14} aria-hidden="true" /> <span>{prop.name}</span>
            </span>
            <select
              className="text-input small"
              value={database.layout?.[prop.id] ?? 'list'}
              onChange={(event) => place(prop.id, event.target.value)}
            >
              {(['list', ...ROW_PLACES] as Array<'list' | RowPlace>).map((item) => (
                <option key={item} value={item}>
                  {t(`database.layoutPlaces.${item}`)}
                </option>
              ))}
            </select>
          </label>
        );
      })}
    </div>
  );
}
