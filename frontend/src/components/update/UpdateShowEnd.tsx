import React from 'react';
import { useT } from '../../i18n';
import { ShowEnd, plainError, spokenSeconds, totalSeconds } from './updatePlayback';
import { UpdateRun } from './updateTypes';

interface Props {
  run: UpdateRun;
  end: ShowEnd;
  /** The stage it stopped at, when it did not finish. */
  stoppedAt: string | undefined;
}

/** How the run ended, in words. The one button is below the stages, where the eye ends. */
export default function UpdateShowEnd({ run, end, stoppedAt }: Props) {
  const { t } = useT();
  const rollback = run.action === 'rollback';
  const total = totalSeconds(run);
  const took = total === null ? null : spokenSeconds(total);
  const detail = plainError(run.error);
  const switched = run.stages.some((s) => s.stage === 'switch');

  let headline: string;
  const lines: string[] = [];
  if (end === 'done') {
    headline = t(rollback ? 'update.show.done.rollback' : 'update.show.done.update', { version: run.to ?? '' });
    if (took) lines.push(t('update.show.total', { time: t(took.key, took.vars) }));
    lines.push(t('update.show.confirmHint'));
  } else if (end === 'rolled_back') {
    headline = t('update.show.rolledBack');
    lines.push(t('update.show.previousRunning', { version: run.from ?? '' }));
  } else {
    headline = t(rollback ? 'update.show.failed.rollback' : 'update.show.failed.update');
    if (run.interrupted) lines.push(t('update.result.interrupted', { stage: t(`update.stage.${run.stage}`) }));
    else if (stoppedAt) lines.push(t('update.show.stoppedAt', { stage: t(`update.stage.${stoppedAt}`) }));
    lines.push(switched ? t('update.result.failed') : t('update.show.unchanged', { version: run.from ?? '' }));
  }

  return (
    <div className={`ushow-end is-${end}`} role="status" aria-live="polite">
      <p className="ushow-headline">{headline}</p>
      {lines.map((line) => <p key={line} className="ushow-line-text">{line}</p>)}
      {end !== 'done' && run.snapshot && <p className="ushow-line-text">{t('update.show.snapshot')} <code>{run.snapshot}</code></p>}
      {end !== 'done' && detail && (
        <details className="ushow-detail">
          <summary>{t('update.check.detail')}</summary>
          <p>{detail}</p>
        </details>
      )}
    </div>
  );
}
