import React from 'react';
import { useT } from '../../../i18n';
import { MecIssue, issueText, systemName } from '../../../hooks/mec/mecError';
import { useMecAccess, useMecWrite } from '../../../hooks/mec/useMecAccess';

interface Props {
  issue?: MecIssue | null;
  /** What the missing system means for this page, in the page's own words. */
  meaning?: string;
  /** True when the page has nothing to show without the system. */
  whole?: boolean;
  onRetry?: () => void;
}

const box = (colour: string, soft: string): React.CSSProperties => ({
  background: soft,
  borderLeft: `3px solid ${colour}`,
  borderRadius: '6px',
  padding: '10px 12px',
  marginBottom: '12px',
  fontSize: '13px',
  color: 'var(--text)',
});

/**
 * The one way a MEC page says that an outside system gave it nothing. A system
 * that was never connected is a state, not a fault: which system, what the
 * page lacks for it, and where to connect it. One that failed gets a short
 * sentence, a retry, and the technical text folded away — a response body is
 * never printed.
 */
export default function MecNotice({ issue, meaning, whole, onRetry }: Props) {
  const { t } = useT();
  const { isAdmin } = useMecAccess();
  if (!issue) return null;
  const system = systemName(issue.system);

  if (issue.reason === 'not_configured' && system) {
    return (
      <div role="status" data-mec-notice="not_configured" data-system={issue.system} style={box('var(--text-muted)', 'var(--surface-alt)')}>
        <strong>{t('mec.notice.notConnected', { system })}</strong>{' '}
        <span style={{ color: 'var(--text-secondary)' }}>
          {meaning || t(whole ? 'mec.notice.needs' : 'mec.notice.partEmpty', { system })}
        </span>{' '}
        {isAdmin
          ? <a href="#mec/mecSettings">{t('mec.notice.openSettings')}</a>
          : <span style={{ color: 'var(--text-secondary)' }}>{t('mec.notice.askAdmin')}</span>}
      </div>
    );
  }

  const sentence = issueText(issue, t);
  // The sentence already is the technical text when nothing better is known.
  const plain = sentence === issue.message ? t('mec.notice.failed') : sentence;
  return (
    <div role="alert" data-mec-notice={issue.reason || 'error'} data-system={issue.system} style={box('var(--danger)', 'var(--danger-soft)')}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
        <span style={{ color: 'var(--danger-strong)' }}>
          {plain}{meaning ? ` ${meaning}` : ''}
        </span>
        {onRetry && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
            {t('mec.notice.retry')}
          </button>
        )}
      </div>
      <details style={{ marginTop: '6px', color: 'var(--text-secondary)', fontSize: '12px' }}>
        <summary style={{ cursor: 'pointer' }}>{t('mec.notice.details')}</summary>
        <code style={{ display: 'block', marginTop: '4px', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
          {[issue.status && `HTTP ${issue.status}`, issue.code, issue.message].filter(Boolean).join(' · ')}
        </code>
      </details>
    </div>
  );
}

/**
 * For a create button on a page that is all about one outside system: the
 * tooltip that says why it is off while that system is away, else nothing.
 */
export function useSystemOff(issue?: MecIssue | null): string | undefined {
  const { t } = useT();
  const away = issue?.system && (issue.reason === 'not_configured' || issue.reason === 'unreachable');
  return away ? t('mec.notice.createNeeds', { system: systemName(issue.system) }) : undefined;
}

/** Beside a MEC page's title while the cluster connection is read-only. */
export function ReadOnlyBadge({ system }: { system?: 'kubernetes' | 'axgate' }) {
  const { t } = useT();
  const { blocked, why } = useMecWrite(system);
  if (!blocked) return null;
  return (
    <span
      title={why}
      data-mec-readonly={system || 'kubernetes'}
      style={{
        marginLeft: '10px',
        padding: '2px 8px',
        borderRadius: '10px',
        fontSize: '11px',
        fontWeight: 600,
        verticalAlign: 'middle',
        whiteSpace: 'nowrap',
        background: 'var(--warning-soft)',
        color: 'var(--warning-strong)',
        border: '1px solid var(--warning)',
      }}
    >
      {t('mec.readOnly.badge')}
    </span>
  );
}

/**
 * Around a form that changes the cluster: on a read-only connection every
 * control inside is disabled, and a line above says why.
 */
export function WriteArea({ children }: { children: React.ReactNode }) {
  const { blocked, why } = useMecWrite();
  if (!blocked) return <>{children}</>;
  return (
    <fieldset disabled title={why} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '6px' }}>{why}</div>
      {children}
    </fieldset>
  );
}
