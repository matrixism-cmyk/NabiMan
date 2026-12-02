import React, { useState } from 'react';
import { useApi } from '../../shared/api/useApi';
import { useT } from '../../i18n';
import { UpdateStatus, dismissVersion, dismissedVersion } from './updateTypes';

/**
 * In the header, for super administrators: "새 버전 v1.0.1" when a newer
 * release has been verified. A click opens the update screen; × puts the
 * badge away for that version (kept in this browser).
 */
export default function UpdateBadge({ enabled, onOpen }: { enabled: boolean; onOpen: () => void }) {
  const { t } = useT();
  // The server looks once a day; asking it every hour is enough for the badge.
  const { data } = useApi<UpdateStatus>(enabled ? '/api/system/update' : '', 3_600_000);
  const [dismissed, setDismissed] = useState(dismissedVersion);
  const version = data?.latest?.newer ? data.latest.version : null;
  if (!enabled || !version || dismissed === version) return null;
  return (
    <span className="update-badge" role="status">
      <button type="button" className="update-badge-open" onClick={onOpen} title={t('update.badge.open', { version })}>
        {t('update.badge', { version })}
      </button>
      <button type="button" className="update-badge-dismiss" aria-label={t('update.badge.dismiss')} title={t('update.badge.dismiss')}
        onClick={() => { dismissVersion(version); setDismissed(version); }}>×</button>
    </span>
  );
}
