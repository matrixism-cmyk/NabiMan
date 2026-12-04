import React from 'react';
import { useT } from '../../i18n';
import { acknowledge } from './updatePlayback';
import { UPDATE_STAGES, UpdateRun } from './updateTypes';

interface Props {
  /** The run in progress, if the server has said so. */
  run: UpdateRun | null;
  reconnecting: boolean;
  lost: boolean;
  /** How the run started from this page ended. */
  result: UpdateRun | null;
  onDismissResult: () => void;
}

function stageState(run: UpdateRun, stage: string): 'done' | 'current' | 'pending' {
  const order = UPDATE_STAGES[run.action];
  const at = order.indexOf(run.stage);
  const mine = order.indexOf(stage);
  if (run.stage === 'done') return 'done';
  if (at < 0) return run.stages.some((s) => s.stage === stage) ? 'done' : 'pending';
  return mine < at ? 'done' : mine === at ? 'current' : 'pending';
}

/** The stages of a running update, the "reconnecting" state while the server restarts, and the result. */
export default function UpdateProgressView({ run, reconnecting, lost, result, onDismissResult }: Props) {
  const { t } = useT();
  if (!run && !reconnecting && !lost && !result) return null;
  const title = (r: UpdateRun) => t(`update.progress.${r.action}`, { from: r.from ?? '?', to: r.to ?? '?' });
  // The server stopped answering: whatever it last said, it is restarting now.
  const shown = (r: UpdateRun): UpdateRun => (reconnecting && r.stage !== 'health' ? { ...r, stage: 'restart' } : r);

  return (
    <section className="update-section" aria-label={t('update.progress')}>
      <h3>{t('update.progress')}</h3>
      {run && (
        <>
          <p>{title(run)}{run.requested_by && <span className="text-secondary"> · {t('update.requestedBy', { user: run.requested_by })}</span>}</p>
          <ol className="update-stages">
            {UPDATE_STAGES[run.action].map((stage) => {
              const state = stageState(shown(run), stage);
              return (
                <li key={stage} className={`update-stage ${state}`} aria-current={state === 'current' ? 'step' : undefined}>
                  <span className="update-stage-name">{t(`update.stage.${stage}`)}</span>
                  <span className="update-stage-state">{t(`update.stageState.${state}`)}</span>
                </li>
              );
            })}
          </ol>
        </>
      )}
      {reconnecting && !lost && <p role="status" className="update-reconnecting">{t('update.reconnecting')}</p>}
      {lost && <p role="alert" className="text-danger">{t('update.lost')}</p>}
      {result && <ResultLine run={result} onDismiss={onDismissResult} />}
    </section>
  );
}

function ResultLine({ run, onDismiss }: { run: UpdateRun; onDismiss: () => void }) {
  const { t } = useT();
  const good = run.stage === 'done';
  // Seen and put away here too: the staged view does not bring this run up again.
  const seen = (then: () => void) => () => { acknowledge(run.started_at); then(); };
  const text = good
    ? t(run.action === 'rollback' ? 'update.result.rolledBackManually' : 'update.result.updated', { version: run.to ?? '' })
    : run.stage === 'rolled_back' ? t('update.result.rolled_back', { version: run.from ?? '' })
      : run.interrupted ? t('update.result.interrupted', { stage: t(`update.stage.${run.stage}`) })
        : t('update.result.failed');
  return (
    <div className={`update-result ${good ? 'good' : 'bad'}`} role={good ? 'status' : 'alert'}>
      <p><strong>{text}</strong></p>
      {run.error && <p className="update-result-detail">{run.error}</p>}
      {good && <p className="text-secondary">{t('update.reloadHint')}</p>}
      <div className="btn-group">
        {good && <button type="button" className="btn btn-primary btn-sm" onClick={seen(() => window.location.reload())}>{t('update.reload')}</button>}
        <button type="button" className="btn btn-secondary btn-sm" onClick={seen(onDismiss)}>{t('common.close')}</button>
      </div>
    </div>
  );
}
