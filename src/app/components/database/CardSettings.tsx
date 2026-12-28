// how the cards of a gallery look, in its layout panel
import { CARD_RATIO, CARD_SIZE } from '../../../core/cards';
import type { CardsDef, DatabaseDef, PageId, ViewDef } from '../../../core/model';
import { t } from '../../i18n';
import { Segmented } from '../SettingsRows';
import { updateView } from './data';

export function Slider({
  label,
  shown,
  onChange,
  ...range
}: {
  label: string;
  shown: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="field db-slider">
      <span>
        {label} <output>{shown}</output>
      </span>
      <input
        type="range"
        aria-valuetext={shown}
        {...range}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

export function CardSettings({
  dbId,
  database,
  view,
}: {
  dbId: PageId;
  database: DatabaseDef;
  view: ViewDef;
}) {
  const cards = view.cards ?? {};
  // only what differs from how cards start is written down
  const set = (change: Partial<CardsDef>) =>
    updateView(dbId, view.id, ({ cards: before, ...rest }) => {
      const next = Object.fromEntries(
        Object.entries({ ...before, ...change }).filter(([, value]) => value !== undefined),
      ) as CardsDef;
      return Object.keys(next).length ? { ...rest, cards: next } : rest;
    });
  const files = database.properties.filter((prop) => prop.type === 'files');
  const picked = cards.image === 'property' ? `prop:${cards.imageProp}` : (cards.image ?? '');
  return (
    <>
      <Slider
        label={t('database.cards.size')}
        shown={String(cards.size ?? CARD_SIZE.start)}
        min={CARD_SIZE.min}
        max={CARD_SIZE.max}
        step={10}
        value={cards.size ?? CARD_SIZE.start}
        onChange={(size) => set({ size })}
      />
      <label className="field">
        <span>{t('database.cards.image')}</span>
        <select
          className="text-input small"
          value={picked}
          onChange={(event) => {
            const { value } = event.target;
            const prop = value.startsWith('prop:') ? value.slice(5) : undefined;
            set({ image: prop ? 'property' : (value as CardsDef['image']) || undefined, imageProp: prop });
          }}
        >
          <option value="">{t('database.cards.images.auto')}</option>
          <option value="cover">{t('database.cards.images.cover')}</option>
          <option value="content">{t('database.cards.images.content')}</option>
          {files.map((prop) => (
            <option key={prop.id} value={`prop:${prop.id}`}>
              {prop.name}
            </option>
          ))}
          <option value="none">{t('database.cards.images.none')}</option>
        </select>
      </label>
      {cards.image !== 'none' && (
        <>
          <div className="field">
            <span>{t('database.cards.fit')}</span>
            <Segmented
              label={t('database.cards.fit')}
              value={cards.fit ?? 'cover'}
              options={[
                ['cover', t('database.cards.fits.cover')],
                ['contain', t('database.cards.fits.contain')],
              ]}
              onChange={(fit) => set({ fit: fit === 'contain' ? fit : undefined })}
            />
          </div>
          <Slider
            label={t('database.cards.ratio')}
            shown={(cards.ratio ?? CARD_RATIO.start).toFixed(2)}
            min={CARD_RATIO.min}
            max={CARD_RATIO.max}
            step={0.05}
            value={cards.ratio ?? CARD_RATIO.start}
            onChange={(ratio) => set({ ratio })}
          />
          <div className="field">
            <span>{t('database.cards.place')}</span>
            <Segmented
              label={t('database.cards.place')}
              value={cards.beside ? 'beside' : 'above'}
              options={[
                ['above', t('database.cards.places.above')],
                ['beside', t('database.cards.places.beside')],
              ]}
              onChange={(place) => set({ beside: place === 'beside' || undefined })}
            />
          </div>
        </>
      )}
      {view.cards && (
        <button
          type="button"
          className="link-button small"
          onClick={() => updateView(dbId, view.id, ({ cards: _old, ...rest }) => rest)}
        >
          {t('database.cards.reset')}
        </button>
      )}
    </>
  );
}
