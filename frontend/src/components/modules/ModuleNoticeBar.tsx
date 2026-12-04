import React from 'react';
import { useT } from '../../i18n';
import type { ModuleNotice } from '../../hooks/useVisibleNav';
import { MY_VIEW_EVENT, moduleNameKey, useModules } from '../../shared/modules';
import './module-notice.css';

/**
 * One slim line over the page about the module of the view that was asked
 * for: hidden by the account itself (shown anyway, with the way to "내 화면"),
 * or switched off (the first screen is shown instead; said once).
 */
export default function ModuleNoticeBar({ notice, onDismiss }: { notice: ModuleNotice | null; onDismiss: () => void }) {
  const { t } = useT();
  const { modules } = useModules();
  if (!notice) return null;
  const name = t(moduleNameKey(notice.module, modules));
  return (
    <div className={`module-notice is-${notice.kind}`} role="status">
      <span>{t(notice.kind === 'hidden' ? 'moduleNotice.hidden' : 'moduleNotice.off', { name })}</span>
      {notice.kind === 'hidden'
        ? <button type="button" className="module-notice-link" onClick={() => window.dispatchEvent(new Event(MY_VIEW_EVENT))}>{t('moduleNotice.openMyView')}</button>
        : <button type="button" className="module-notice-close" aria-label={t('common.close')} title={t('common.close')} onClick={onDismiss}>×</button>}
    </div>
  );
}
