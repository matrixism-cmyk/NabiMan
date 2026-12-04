import React, { useState } from 'react';
import { apiPost } from '../../shared/api/useApi';
import { confirmDialog } from '../../shared/ui/ConfirmDialog';
import DismissibleMessage from '../../shared/ui/DismissibleMessage';
import { useT } from '../../i18n';
import ReleaseNotes from './ReleaseNotes';
import UpdateHistory from './UpdateHistory';
import UpdateProgressView from './UpdateProgressView';
import UpdateShow from './UpdateShow';
import { useUpdateShow } from './useUpdateShow';
import { useUpdateStatus } from './useUpdateStatus';
import { UpdateBlocker, UpdateComponent, UpdateStatus, shownTime, updatable } from './updateTypes';
import './update.css';

/** 시스템 → 나비맨 업데이트: NabiMan's own version, the latest verified release, and installing it. */
export default function UpdatePanel() {
  const { t, lang } = useT();
  const watch = useUpdateStatus();
  const show = useUpdateShow(watch);
  const [checking, setChecking] = useState(false);
  const [asking, setAsking] = useState(false);
  const [message, setMessage] = useState('');
  const { data } = watch;

  if (watch.loading && !data) return <div className="panel loading">{t('common.loading')}</div>;
  if (!data) return <div className="panel error">{t('common.error')}: {watch.error}</div>;

  const busy = asking || Boolean(data.progress) || watch.reconnecting;
  const latest = data.latest;
  const core = data.components.find((c) => c.id === 'core');
  const text = (blocker: UpdateBlocker) => {
    // The same reason reads differently where there is no systemd.
    const key = data.install.mode === 'managed' && blocker.code === 'no_updater' ? 'update.blocker.no_updater.managed' : `update.blocker.${blocker.code}`;
    const own = t(key);
    if (key !== `update.blocker.${blocker.code}`) return own;
    // A reason this page has no words for: the server's own.
    return own === `update.blocker.${blocker.code}` ? blocker.detail : own;
  };

  const check = async () => {
    setChecking(true); setMessage('');
    try {
      const res = await apiPost<UpdateStatus>('/api/system/update/check', {});
      if (res.success && res.data) watch.accept(res.data); else setMessage(res.message || t('common.error'));
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : t('common.error'));
    } finally { setChecking(false); }
  };

  /** Asks, then starts; the answer is the new state with the run in progress. */
  const start = async (path: string, body: object, question: string, danger: boolean) => {
    const ok = await confirmDialog({ title: t('update.confirmApplyTitle'), message: question, confirmLabel: danger ? t('update.rollback') : t('update.applyNow'), danger });
    if (!ok) return;
    setAsking(true); setMessage('');
    try {
      const res = await apiPost<UpdateStatus & { blockers?: UpdateBlocker[] }>(path, body);
      if (res.success && res.data) { show.reopen(); watch.accept(res.data, true); }
      else {
        const first = res.data?.blockers?.[0];
        setMessage(first ? text(first) : res.message || t('common.error'));
        watch.refetch();
      }
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : t('common.error'));
    } finally { setAsking(false); }
  };
  const applyUpdate = (component: UpdateComponent) => start('/api/system/update/apply', { component: component.id, version: component.latest },
    [t('update.confirmApply', { version: component.latest ?? '' }), data.current.dev_build ? t('update.devBuild.confirm', { version: component.latest ?? '' }) : '',
      component.data_format.changes ? t('update.dataFormatNote') : ''].filter(Boolean).join('\n\n'), false);
  const rollback = () => start('/api/system/update/rollback', {}, t('update.confirmRollback', { version: data.rollback.to ?? '' }), true);

  const last = data.check.last;
  const notes = core ? (lang === 'ko' ? core.notes_ko : core.notes_en || core.notes_ko) : '';
  const notesInKorean = Boolean(core && lang !== 'ko' && !core.notes_en && core.notes_ko);
  const packaged = updatable(data);
  const layout = data.install.layout;
  // Why there is no button here, most telling reason first; a run in progress and "up to date" speak for themselves.
  const reason = data.apply.blockers.find((b) => !['in_progress', 'up_to_date', 'no_release'].includes(b.code));

  return (
    <div className="panel">
      <div className="panel-header">
        <h2>{t('update.title')}</h2>
        <button type="button" className="btn btn-secondary btn-sm" onClick={check} disabled={checking || busy}>
          {checking ? t('update.checking') : t('update.checkNow')}
        </button>
      </div>
      <p className="text-secondary">{t('update.intro')}</p>
      {message && <DismissibleMessage onDismiss={() => setMessage('')}>{message}</DismissibleMessage>}

      <div className="info-grid">
        <div className="info-item"><span className="info-label">{t('update.installedVersion')}</span><span className="info-value"><code>{data.current.version}</code></span></div>
        <div className="info-item"><span className="info-label">{t('update.commit')}</span><span className="info-value"><code>{data.current.commit}</code></span></div>
        <div className="info-item"><span className="info-label">{t('update.installKind')}</span><span className="info-value">{t(`update.mode.${data.install.mode}`)}</span></div>
        <div className="info-item"><span className="info-label">{t('update.lastCheck')}</span>
          <span className="info-value">{last ? shownTime(last.checked_at) : t('update.neverChecked')}</span></div>
      </div>
      {data.install.mode === 'managed' && layout && (
        <p className="text-secondary update-hint update-layout">{t('update.layout')}: <code>{layout.lib_dir}</code>
          {data.current.directory ? <> · {t('update.layout.running')} <code>{data.current.directory}</code></> : null}
          {layout.conf ? <> · <code>{layout.conf}</code></> : null}</p>
      )}
      {data.current.dev_build && (
        <p className="update-hint update-dev-build" role="note">
          <strong>{t('update.devBuild')}</strong>
          {' '}{t(latest?.newer ? 'update.devBuild.newer' : 'update.devBuild.same', { version: latest?.version ?? data.current.version })}
        </p>
      )}
      {!data.check.enabled && <p className="text-secondary">{t('update.checkOff')}</p>}
      {last && (
        <div className={`update-check ${last.ok ? '' : 'bad'}`} role={last.ok ? 'status' : 'alert'}>
          <p>{t(`update.check.${last.outcome}`, { version: latest?.version ?? '' })}</p>
          {!last.ok && <details><summary>{t('update.check.detail')}</summary>{last.message}</details>}
        </div>
      )}
      {data.install.key_error && <p role="alert" className="text-danger">{data.install.key_error}</p>}

      {show.feed && <UpdateShow run={show.feed.run} away={show.feed.away} lost={show.feed.lost} onConfirm={show.confirm} onBackground={show.background} />}
      <UpdateProgressView run={data.progress} reconnecting={watch.reconnecting} lost={watch.lost} result={watch.result} onDismissResult={watch.clearResult} />

      <section className="update-section">
        <h3>{t('update.components')}</h3>
        <table className="data-table">
          <thead><tr>
            <th>{t('update.component')}</th>
            <th>{t('update.col.installed')}</th>
            <th>{t('update.col.latest')}</th>
            <th>{t('common.status')}</th>
            <th>{t('common.actions')}</th>
          </tr></thead>
          <tbody>
            {data.components.map((c) => (
              <tr key={c.id}>
                <td><strong>{c.id === 'core' ? t('update.component.core') : c.id}</strong>
                  {c.id === 'core' && <span className="update-component-hint">{t('update.component.coreHint')}</span>}</td>
                <td><code>{c.installed}</code></td>
                <td>{c.latest ? <code>{c.latest}</code> : '—'}</td>
                <td><span className={`status-badge ${c.status === 'current' ? 'up' : c.status === 'update_available' ? 'update-new' : 'update-unknown'}`}>{t(`update.status.${c.status}`)}</span></td>
                <td>
                  {c.status === 'update_available' && packaged && (
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => applyUpdate(c)} disabled={busy || !data.apply.available}>
                      {t('update.applyNow')}
                    </button>
                  )}
                  {c.status === 'update_available' && !packaged && <span className="text-secondary">{t(`update.mode.${data.install.mode}`)}</span>}
                </td>
              </tr>
            ))}
            {(data.modules || []).map((m) => (
              <tr key={`module:${m.id}`} className="update-module-row">
                <td>{t(m.name)}</td>
                <td colSpan={2}><span className="text-secondary">{t('modules.coreIncluded')}</span></td>
                <td><span className={`status-badge ${m.state === 'off' ? 'update-unknown' : 'up'}`}>{t(`modules.state.${m.state}`)}</span></td>
                <td />
              </tr>
            ))}
          </tbody>
        </table>
        {core?.status === 'update_available' && packaged && data.apply.available && <p className="text-secondary update-hint">{t('update.restartNote')}</p>}
        {core?.status === 'update_available' && core.data_format.changes && <p className="update-hint" role="note">{t('update.dataFormatNote')}</p>}
      </section>

      {reason && (core?.status === 'update_available' || !packaged) && (
        <div className="update-unavailable" role="note">
          <p><strong>{t('update.unavailable')}</strong></p>
          <p>{text(reason)}{reason.code === 'upgrade_path' && latest ? ` (${latest.min_upgrade_from})` : ''}</p>
          {data.install.mode === 'dev' && <p className="text-secondary">{t('update.devNote')}</p>}
          {data.install.mode === 'source' && <p className="text-secondary">{t('update.howToPackage', { docs: data.install.docs })}</p>}
        </div>
      )}

      {core && latest && notes && (
        <section className="update-section">
          <h3>{t('update.notesOf', { version: latest.version })}</h3>
          <p className="text-secondary">{t('update.released', { date: shownTime(latest.released_at) })}{notesInKorean ? ` · ${t('update.notesKoreanOnly')}` : ''}</p>
          <ReleaseNotes source={notes} />
        </section>
      )}

      <UpdateHistory status={data} busy={busy} onRollback={rollback}
        refreshKey={`${data.last_run?.updated_at ?? ''}|${data.progress ? 'run' : 'idle'}`} />
    </div>
  );
}
