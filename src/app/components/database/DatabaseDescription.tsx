import { EyeOff } from 'lucide-react';
import type { PageMeta } from '../../../core/model';
import { t } from '../../i18n';
import { updateDatabase } from './data';
import { WrappedText } from './PropertyValue';

// a few words under a database's title saying what it is for, kept when hidden
export function DatabaseDescription({
  page,
  editable,
  adding,
  onDone,
}: {
  page: PageMeta;
  editable: boolean;
  // set when the page header asked to write one
  adding: boolean;
  onDone: () => void;
}) {
  const { description = '', hideDescription } = page.database!;
  if (hideDescription || (!description && !adding)) return null;
  return (
    <div className="db-description">
      <WrappedText
        label={t('database.description')}
        className="db-description-text"
        value={description}
        placeholder={t('database.descriptionPlaceholder')}
        editable={editable}
        autoFocus={adding}
        onCommit={(text) => {
          const words = text.trim();
          updateDatabase(page.id, ({ description: _old, ...rest }) =>
            words ? { ...rest, description: words } : rest,
          );
        }}
        onDone={onDone}
      />
      {editable && description && (
        <button
          type="button"
          className="icon-button tiny"
          aria-label={t('database.hideDescription')}
          title={t('database.hideDescription')}
          onClick={() => updateDatabase(page.id, (current) => ({ ...current, hideDescription: true }))}
        >
          <EyeOff size={13} />
        </button>
      )}
    </div>
  );
}
