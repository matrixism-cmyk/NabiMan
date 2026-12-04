import React, { useEffect, useState } from 'react';
import { apiRequest } from '../api/useApi';
import { useT } from '../i18n';
import Modal from '../ui/Modal';
import { useModules } from './ModulesProvider';
import { MY_VIEW_EVENT, ModuleRow } from './moduleTypes';
import './my-view.css';

/**
 * "내 화면": the button and its dialog. There only while the super
 * administrator has left at least one module to each user's choice.
 */
export default function MyViewButton({ className = 'btn btn-secondary' }: { className?: string }) {
  const { t } = useT();
  const { modules } = useModules();
  const [open, setOpen] = useState(false);
  const optional = modules.filter((row) => row.state === 'optional');
  const any = optional.length > 0;
  // A notice elsewhere on the page ("숨긴 모듈입니다") links here.
  useEffect(() => {
    if (!any) return undefined;
    const show = () => setOpen(true);
    window.addEventListener(MY_VIEW_EVENT, show);
    return () => window.removeEventListener(MY_VIEW_EVENT, show);
  }, [any]);
  if (!any) return null;
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>{t('myView.title')}</button>
      {open && <MyViewDialog rows={optional} onClose={() => setOpen(false)} />}
    </>
  );
}

function MyViewDialog({ rows, onClose }: { rows: ModuleRow[]; onClose: () => void }) {
  const { t } = useT();
  const { accept } = useModules();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  // Saved as it is switched; the answer is the new list, so the menus follow at once.
  const choose = async (id: string, choice: boolean | null) => {
    setBusy(id);
    setError('');
    try {
      const res = await apiRequest<{ modules: ModuleRow[] }>('/api/modules/mine', { method: 'PUT', body: JSON.stringify({ choices: { [id]: choice } }) });
      if (res.success && res.data?.modules) accept(res.data.modules);
      else setError(t('myView.saveFailed', { message: res.message || t('common.error') }));
    } catch (e) {
      setError(t('myView.saveFailed', { message: e instanceof Error ? e.message : t('common.networkError') }));
    }
    setBusy('');
  };

  return (
    <Modal onClose={onClose} title={t('myView.title')} className="my-view">
      <p className="text-secondary my-view-intro">{t('myView.intro')}</p>
      {error && <div className="message" role="alert">{error}</div>}
      <ul className="my-view-list">
        {rows.map((row) => (
          <li key={row.id} className={row.visible ? '' : 'is-hidden'}>
            <label className="my-view-row">
              <span className="my-view-text">
                <strong>{t(row.name)}</strong>
                <span>{t(`${row.name}.desc`)}</span>
              </span>
              <input type="checkbox" role="switch" className="mod-switch" checked={row.visible} disabled={busy === row.id}
                aria-label={t('myView.show', { name: t(row.name) })} onChange={(e) => choose(row.id, e.target.checked)} />
            </label>
            <div className="my-view-default">
              {row.mine === null
                ? <span>{t(row.default_on ? 'myView.followsDefault.on' : 'myView.followsDefault.off')}</span>
                : <button type="button" className="my-view-reset" disabled={busy === row.id} onClick={() => choose(row.id, null)}>{t('myView.useDefault')}</button>}
            </div>
          </li>
        ))}
      </ul>
      <div className="btn-group my-view-actions">
        <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.close')}</button>
      </div>
    </Modal>
  );
}
