import { useSyncExternalStore } from 'react';
import { useTranslation } from '../i18n';
import type { ImportJob } from '../importJob';
import { Dialog } from './primitives';

// how far an import is, over everything else as pages can't be told apart from it until it is done. only the
// button stops it, not a click beside it
export function ImportDialog({ job }: { job: ImportJob }) {
  const { t } = useTranslation();
  const { text, share } = useSyncExternalStore(job.subscribe, job.step);
  const percent = share === null ? undefined : Math.round(share * 100);
  return (
    <Dialog
      title={t('importing.title', { name: job.name })}
      size="small"
      className="import-dialog"
      footer={
        <button type="button" className="button" onClick={job.stop}>
          {t('common.cancel')}
        </button>
      }
    >
      <div
        className={`import-bar${share === null ? ' is-waiting' : ''}`}
        role="progressbar"
        aria-label={t('importing.title', { name: job.name })}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={text}
      >
        <span style={share === null ? undefined : { width: `${share * 100}%` }} />
      </div>
      <p className="import-step">{text}</p>
    </Dialog>
  );
}
