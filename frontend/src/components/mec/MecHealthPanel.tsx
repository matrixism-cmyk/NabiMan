import React from 'react';
import { useT } from '../../i18n';
import { useMecApi } from '../../hooks/mec/useMecApi';
import { MecNotice, PanelLayout, StatusBadge } from './common';

interface HealthEntry {
  connected: boolean;
  endpoint: string;
  latency_ms?: number | null;
  error?: string | null;
  /** Why it is not connected; absent while it is. */
  reason?: 'not_configured' | 'unreachable' | 'forbidden' | null;
  /** Kubernetes only: may the connection change the cluster? */
  can_write?: boolean | null;
}

interface HealthSummary {
  kubernetes: HealthEntry;
  rancher: HealthEntry;
  axgate: HealthEntry;
  harbor: HealthEntry;
  mode: string;
}

function isMock(endpoint: string): boolean {
  return endpoint.startsWith('mock://');
}

function latencyTone(ms: number | null | undefined): 'success' | 'warning' | 'error' {
  if (ms === null || ms === undefined) return 'error';
  if (ms > 1000) return 'error';
  if (ms > 300) return 'warning';
  return 'success';
}

function StatusCard({
  label,
  entry,
  icon,
}: {
  label: string;
  entry: HealthEntry;
  icon: React.ReactNode;
}) {
  const { t } = useT();
  const mock = isMock(entry.endpoint);
  // Never set up is a state of this install, not an outage.
  const unset = !entry.connected && entry.reason === 'not_configured';
  const color = unset || mock ? 'var(--text-muted)' : entry.connected ? 'var(--success)' : 'var(--danger)';
  return (
    <div
      style={{
        background: 'var(--surface)',
        borderRadius: '8px',
        border: '1px solid var(--track)',
        borderLeft: `3px solid ${color}`,
        padding: '16px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <h3
          style={{
            margin: 0,
            fontSize: '14px',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <span style={{ color, fontSize: '16px' }}>{icon}</span>
          {label}
        </h3>
        <StatusBadge tone={mock || unset ? 'neutral' : entry.connected}>
          {mock ? 'Mock' : entry.connected ? 'connected' : unset ? t('mec.health.notSetUp') : 'disconnected'}
        </StatusBadge>
      </div>
      <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
        <div>
          <span style={{ color: 'var(--text-muted)' }}>endpoint:</span>{' '}
          <code style={{ fontSize: '11px' }}>{entry.endpoint}</code>
        </div>
        {entry.latency_ms !== null && entry.latency_ms !== undefined && (
          <div style={{ marginTop: '4px' }}>
            <span style={{ color: 'var(--text-muted)' }}>latency:</span>{' '}
            <StatusBadge tone={latencyTone(entry.latency_ms)}>
              {entry.latency_ms}ms
            </StatusBadge>
          </div>
        )}
        {entry.can_write === false && (
          <div style={{ marginTop: '4px' }} title={t('mec.readOnly.why')}>
            <StatusBadge tone="warning">{t('mec.readOnly.badge')}</StatusBadge>
          </div>
        )}
        {entry.error && (
          <div
            style={{
              marginTop: '6px',
              color: unset ? 'var(--text-secondary)' : 'var(--danger-strong)',
              background: unset ? 'var(--surface-alt)' : 'var(--danger-soft)',
              padding: '4px 8px',
              borderRadius: '4px',
              fontSize: '11px',
            }}
          >
            {entry.error}
          </div>
        )}
      </div>
    </div>
  );
}

export default function MecHealthPanel() {
  const { t } = useT();
  const { data, loading, failure, refetch } = useMecApi<HealthSummary>(
    '/api/mec/v1/health/summary',
    30_000,
  );

  const connected = data
    ? [data.kubernetes, data.rancher, data.axgate, data.harbor].filter(
        (e) => e.connected && !isMock(e.endpoint),
      ).length
    : 0;

  return (
    <PanelLayout
      title={t('mec.health.title')}
      subtitle={
        data
          ? t('mec.health.subtitle', { mode: data.mode, connected })
          : t('mec.health.checking')
      }
      actions={
        <button className="btn btn-secondary" onClick={refetch}>
          {t('mec.health.recheck')}
        </button>
      }
    >
      <MecNotice issue={failure} whole onRetry={refetch} />
      {loading && !data && <div style={{ color: 'var(--text-secondary)' }}>{t('mec.health.checking')}</div>}

      {data && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
            gap: '12px',
          }}
        >
          <StatusCard label="Kubernetes API" entry={data.kubernetes} icon="⎈" />
          <StatusCard label="Rancher" entry={data.rancher} icon="⚓" />
          <StatusCard label="AXGATE Firewall" entry={data.axgate} icon="🛡" />
          <StatusCard label="Harbor Registry" entry={data.harbor} icon="📦" />
        </div>
      )}
    </PanelLayout>
  );
}
