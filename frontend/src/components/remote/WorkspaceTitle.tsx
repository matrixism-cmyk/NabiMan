import React from 'react';
import { useT } from '../../shared/i18n';
import ProtocolBadges from './ProtocolBadges';
import type { RemoteServer } from './remoteTypes';

interface Props {
  title: string;
  sub: string;
  server?: RemoteServer;
  /** On a phone: the way back to the list. */
  onBack?: () => void;
}

/** The header's left side: what is selected, and what is known about it. */
export default function WorkspaceTitle({ title, sub, server, onBack }: Props) {
  const { t } = useT();
  return (
    <div className="rw-head-title">
      {onBack && (
        <button type="button" className="rw-back" onClick={onBack} aria-label={t('remote.backToList')}>‹</button>
      )}
      <h2>{title}</h2>
      {server && <ProtocolBadges server={server} />}
      {sub && <code>{sub}</code>}
      {server?.has_password && (
        <span className="tag-badge" title={t('remote.passwordStoredHint')}>🔑 {t('remote.passwordStored')}</span>
      )}
      {server?.tags.map(tag => <span key={tag} className="tag-badge">{tag}</span>)}
    </div>
  );
}
