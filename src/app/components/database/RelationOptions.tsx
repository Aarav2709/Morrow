import { t } from '../../i18n';

// choices of a relation shared by its settings and the form that makes a new one

// a relation of a database to itself made two-way: one property that links both ways, or two that answer
// each other
export function SelfTwoWay({
  separate,
  onChange,
}: {
  separate: boolean;
  onChange: (separate: boolean) => void;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={t('database.relationSelfWay')}>
      {(
        [
          [false, t('database.relationSelfSame')],
          [true, t('database.relationSelfSeparate')],
        ] as const
      ).map(([value, label]) => (
        <button
          key={label}
          type="button"
          role="radio"
          aria-checked={separate === value}
          className={separate === value ? 'is-active' : ''}
          onClick={() => separate !== value && onChange(value)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

// how many pages a relation holds: as many as wanted, or one that the next one picked takes the place of
export function RelationLimit({
  limit,
  onChange,
}: {
  limit: 1 | undefined;
  onChange: (limit: 1 | undefined) => void;
}) {
  return (
    <div className="field">
      <span>{t('database.relationLimit')}</span>
      <div className="segmented" role="radiogroup" aria-label={t('database.relationLimit')}>
        {(
          [
            [undefined, t('database.relationNoLimit')],
            [1, t('database.relationLimitOne')],
          ] as const
        ).map(([value, label]) => (
          <button
            key={label}
            type="button"
            role="radio"
            aria-checked={limit === value}
            className={limit === value ? 'is-active' : ''}
            onClick={() => limit !== value && onChange(value)}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
