import React from 'react';
import { useApi } from '../../shared/api/useApi';
import { useT } from '../../i18n';
import { UpdateHistoryEntry, UpdateStatus, shownTime } from './updateTypes';

interface Props {
  status: UpdateStatus;
  busy: boolean;
  onRollback: () => void;
  /** Changes when a run ends, so the list is read again. */
  refreshKey: string;
}

/** Installed versions (with the way back to the previous one) and the list of finished runs. */
export default function UpdateHistory({ status, busy, onRollback, refreshKey }: Props) {
  const { t } = useT();
  const { data } = useApi<{ entries: UpdateHistoryEntry[] }>(`/api/system/update/history?${encodeURIComponent(refreshKey)}`);
  const entries = data?.entries ?? [];
  const packaged = status.install.mode === 'packaged';
  const blocker = status.rollback.blockers.find((b) => b.code !== 'in_progress');

  return (
    <>
      {packaged && (
        <section className="update-section">
          <h3>{t('update.installedVersions')}</h3>
          <ul className="update-versions">
            {status.installed_versions.map((v) => (
              <li key={v.version}>
                <code>{v.version}</code>
                {v.current && <span className="status-badge up">{t('update.version.current')}</span>}
                {v.previous && <span className="status-badge">{t('update.version.previous')}</span>}
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRollback} disabled={busy || !status.rollback.available}>
            {t('update.rollback')}{status.rollback.to ? ` (${status.rollback.to})` : ''}
          </button>
          {blocker && <p className="text-secondary update-hint">{t(`update.blocker.${blocker.code}`)}</p>}
        </section>
      )}
      <section className="update-section">
        <h3>{t('update.history')}</h3>
        {entries.length === 0 ? <p className="text-secondary">{t('update.history.empty')}</p> : (
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr>
                <th>{t('update.history.when')}</th>
                <th>{t('update.history.what')}</th>
                <th>{t('update.history.versions')}</th>
                <th>{t('update.history.result')}</th>
                <th>{t('update.history.who')}</th>
              </tr></thead>
              <tbody>
                {entries.map((e, i) => (
                  <tr key={`${e.started_at}-${i}`}>
                    <td>{shownTime(e.finished_at || e.started_at)}</td>
                    <td>{t(`update.action.${e.action}`)}</td>
                    <td><code>{e.from ?? '?'}</code> → <code>{e.to ?? '?'}</code></td>
                    <td>
                      <span className={`status-badge ${e.result === 'done' ? 'up' : 'down'}`}>{t(`update.stage.${e.result}`)}</span>
                      {e.error && <div className="text-secondary update-history-error">{e.error}</div>}
                    </td>
                    <td>{e.actor ?? <span className="text-secondary">{t('update.history.console')}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
