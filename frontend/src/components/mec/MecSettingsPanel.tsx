import React, { useState } from 'react';
import { useT } from '../../i18n';
import { useMecApi } from '../../hooks/mec/useMecApi';
import { ThemeSelector } from '../../shared/theme';
import { MecNotice, ReadOnlyBadge } from './common';

interface KubeSettings {
  kubeconfig_path?: string | null;
  namespace: string;
  configured: boolean;
}

interface EndpointSettings {
  url?: string | null;
  username_configured: boolean;
  secret_configured: boolean;
  insecure_tls: boolean;
  configured: boolean;
}

interface AxgateSettings {
  host?: string | null;
  port: number;
  username_configured: boolean;
  password_configured: boolean;
  configured: boolean;
}

interface Snapshot {
  mode: string;
  read_only: boolean;
  skip_confirm: boolean;
  kubernetes: KubeSettings;
  rancher: EndpointSettings;
  axgate: AxgateSettings;
  harbor: EndpointSettings;
  systemd_dropin_sample: string;
}

function Badge({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      style={{
        padding: '2px 8px',
        borderRadius: '10px',
        fontSize: '11px',
        background: ok ? 'var(--success-soft)' : 'var(--danger-soft)',
        color: ok ? 'var(--success-strong)' : 'var(--danger-strong)',
      }}
    >
      {ok ? '✓ ' + label : '✗ ' + label}
    </span>
  );
}

function Row({
  label,
  value,
  badges,
}: {
  label: string;
  value?: React.ReactNode;
  badges: React.ReactNode;
}) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '8px 0',
        borderBottom: '1px solid var(--track)',
      }}
    >
      <div>
        <div style={{ fontWeight: 500 }}>{label}</div>
        <div style={{ fontSize: '12px', color: 'var(--text-secondary)', fontFamily: 'monospace' }}>
          {value || '-'}
        </div>
      </div>
      <div style={{ display: 'flex', gap: '4px' }}>{badges}</div>
    </div>
  );
}

export default function MecSettingsPanel() {
  const { t } = useT();
  const { data, loading, failure, refetch } = useMecApi<Snapshot>(
    '/api/mec/v1/settings/snapshot',
    60_000,
  );
  const [copied, setCopied] = useState(false);

  const copyDropin = () => {
    if (!data) return;
    navigator.clipboard.writeText(data.systemd_dropin_sample);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <h2>{t('mec.settings.title')}<ReadOnlyBadge /></h2>
        <button className="btn btn-secondary" onClick={refetch}>
          {t('mec.action.refresh')}
        </button>
      </div>

      <MecNotice issue={failure} whole onRetry={refetch} />
      {loading && !data && <div className="panel-loading">{t('mec.state.loading')}</div>}

      {data && (
        <>
          {data.read_only && (
            <div
              className="panel-card"
              style={{
                background: 'var(--warning-soft)',
                borderLeft: '4px solid var(--warning)',
                marginBottom: '16px',
              }}
            >
              <strong>🔒 {t('mec.settings.readOnlyBanner')}</strong> {t('mec.settings.readOnlyBody')}{' '}
              <code>NABIMAN_MEC_READ_ONLY=false</code> {t('mec.settings.readOnlyBodyAfter')}
            </div>
          )}
          <div className="panel-card" style={{ marginBottom: '16px' }}>
            <h3 style={{ marginTop: 0 }}>
              {t('mec.settings.currentTitle', {
                mode: data.mode,
                flags:
                  (data.read_only ? t('mec.settings.flagReadOnly') : '') +
                  (data.skip_confirm ? t('mec.settings.flagConfirmSkipped') : ''),
              })}
            </h3>
            <Row
              label="Kubernetes"
              value={data.kubernetes.kubeconfig_path || t('mec.settings.kubeInCluster')}
              badges={
                <>
                  <Badge ok={data.kubernetes.configured} label="configured" />
                </>
              }
            />
            <Row
              label="Rancher"
              value={data.rancher.url}
              badges={
                <>
                  <Badge ok={!!data.rancher.url} label="URL" />
                  <Badge ok={data.rancher.secret_configured} label="Token" />
                </>
              }
            />
            <Row
              label="AXGATE"
              value={
                data.axgate.host
                  ? `${data.axgate.host}:${data.axgate.port}`
                  : undefined
              }
              badges={
                <>
                  <Badge ok={!!data.axgate.host} label="Host" />
                  <Badge ok={data.axgate.username_configured} label="User" />
                  <Badge ok={data.axgate.password_configured} label="Pass" />
                </>
              }
            />
            <Row
              label="Harbor"
              value={data.harbor.url}
              badges={
                <>
                  <Badge ok={!!data.harbor.url} label="URL" />
                  <Badge ok={data.harbor.username_configured} label="User" />
                  <Badge ok={data.harbor.secret_configured} label="Pass" />
                </>
              }
            />
          </div>

          <div
            className="panel-card"
            style={{ marginBottom: '16px' }}
          >
            <h3 style={{ marginTop: 0 }}>{t('mec.settings.themeTitle')}</h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: '13px', marginBottom: '12px' }}>
              {t('mec.settings.themeBody')}
            </p>
            <ThemeSelector />
          </div>

          <div className="panel-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0 }}>{t('mec.settings.dropinTitle')}</h3>
              <button className="btn btn-secondary btn-small" onClick={copyDropin}>
                {copied ? t('mec.settings.copied') : t('mec.settings.copy')}
              </button>
            </div>
            <p style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>
              {t('mec.settings.dropinBodyBefore')} <code>/etc/systemd/system/nabiman.service.d/mec.conf</code> {t('mec.settings.dropinBodyAfter')}
            </p>
            <pre
              style={{
                background: 'var(--screen-bg)',
                color: 'var(--screen-fg)',
                padding: '12px',
                borderRadius: '6px',
                fontSize: '12px',
                overflow: 'auto',
                maxHeight: '400px',
              }}
            >
              {data.systemd_dropin_sample}
            </pre>
          </div>
        </>
      )}
    </div>
  );
}
