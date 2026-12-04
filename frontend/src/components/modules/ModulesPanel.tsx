import React, { useEffect, useState } from 'react';
import { useT } from '../../i18n';
import { apiRequest } from '../../shared/api/useApi';
import { ModuleRow, ModuleState, useModules } from '../../shared/modules';
import '../../shared/modules/my-view.css';
import { confirmDialog } from '../../shared/ui/ConfirmDialog';
import ModuleCard from './ModuleCard';
import { errorSentence, menuWords, surfaceWords } from './moduleWords';
import './modules.css';

interface Answer { modules?: ModuleRow[]; code?: string; module?: string }

/**
 * 최고관리자 → 모듈: which parts of NabiMan this server shows. Each module is
 * off, on, or left to each user; a change is saved as it is made and the
 * menus follow without a reload.
 */
export default function ModulesPanel() {
  const { t } = useT();
  const { modules, ready, refresh, accept } = useModules();
  const [busy, setBusy] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  // The status (an add-on installed since, a collector that recovered) is as of now.
  useEffect(() => { refresh(); }, [refresh]);

  const change = async (row: ModuleRow, state: ModuleState, defaultOn = row.default_on) => {
    if (state === 'off' && row.state !== 'off') {
      const name = t(row.name);
      const ok = await confirmDialog({
        title: t('modules.offConfirm.title', { name }),
        message: t('modules.offConfirm.message', { name }),
        items: [menuWords(row, t), surfaceWords(row, t)].filter(Boolean),
        confirmLabel: t('modules.offConfirm.ok'),
        danger: true,
      });
      if (!ok) return;
    }
    setBusy(row.id);
    setErrors((e) => ({ ...e, [row.id]: '' }));
    try {
      const res = await apiRequest<Answer>(`/api/modules/${encodeURIComponent(row.id)}`, {
        method: 'PUT', body: JSON.stringify({ state, default_on: defaultOn }),
      });
      if (res.success && res.data?.modules) accept(res.data.modules);
      else setErrors((e) => ({ ...e, [row.id]: errorSentence(res.data?.code, res.message, t) }));
    } catch (e) {
      setErrors((prev) => ({ ...prev, [row.id]: errorSentence(undefined, e instanceof Error ? e.message : t('common.networkError'), t) }));
    }
    setBusy('');
  };

  if (!ready) return <div className="panel loading">{t('common.loading')}</div>;
  return (
    <div className="panel modules-panel">
      <h2>{t('modules.title')}</h2>
      <p className="text-secondary modules-intro">{t('modules.intro')}</p>
      <ul className="mod-list">
        {modules.map((row) => (
          <ModuleCard key={row.id} row={row} busy={busy === row.id} error={errors[row.id]}
            onState={(state) => change(row, state)} onDefault={(on) => change(row, row.state, on)} />
        ))}
      </ul>
    </div>
  );
}
