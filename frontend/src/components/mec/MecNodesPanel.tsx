import React, { useState } from 'react';
import { useT } from '../../i18n';
import { useMecList } from '../../hooks/mec/useMecApi';
import { MecNode } from '../../types/mec';
import MecNodeDetail from './MecNodeDetail';
import {
  BarChart,
  MecNotice,
  PanelLayout,
  Section,
  SortableTable,
  StatusBadge,
  Toolbar,
} from './common';

function parseMemoryGi(s: string): number {
  if (!s) return 0;
  const match = /^([\d.]+)\s*(Ki|Mi|Gi|Ti|Pi|K|M|G|T)?$/.exec(s.trim());
  if (!match) return parseFloat(s) || 0;
  const v = parseFloat(match[1]);
  const unit = match[2] || 'Gi';
  switch (unit) {
    case 'Ki':
    case 'K':
      return v / (1024 * 1024);
    case 'Mi':
    case 'M':
      return v / 1024;
    case 'Gi':
    case 'G':
      return v;
    case 'Ti':
    case 'T':
      return v * 1024;
    case 'Pi':
      return v * 1024 * 1024;
    default:
      return v;
  }
}

export default function MecNodesPanel() {
  const { t } = useT();
  const { data, loading, failure, refetch } = useMecList<MecNode>(
    '/api/mec/v1/nodes',
    30_000,
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  if (selected) {
    return (
      <MecNodeDetail
        nodeName={selected}
        onClose={() => {
          setSelected(null);
          refetch();
        }}
      />
    );
  }

  const nodes = data || [];
  const ready = nodes.filter((n) => n.status === 'Ready').length;
  const totalGpu = nodes.reduce((s, n) => s + (n.gpu_info?.total_slots || 0), 0);
  const allocatedGpu = nodes
    .filter((n) => n.current_tenant)
    .reduce((s, n) => s + (n.gpu_info?.total_slots || 0), 0);

  return (
    <PanelLayout
      title={t('mec.node.title')}
      subtitle={t('mec.node.subtitle', { count: nodes.length, ready, allocated: allocatedGpu, total: totalGpu })}
      actions={
        <button className="btn btn-secondary" onClick={refetch}>
          {t('mec.action.refresh')}
        </button>
      }
    >
      <MecNotice issue={failure} whole onRetry={refetch} />

      {nodes.length > 0 && totalGpu > 0 && (
        <Section title={t('mec.node.gpuSlotSection')}>
          <BarChart
            data={nodes
              .filter((n) => (n.gpu_info?.total_slots ?? 0) > 0)
              .map((n) => ({
                label: `${n.name} — ${n.gpu_info?.model || ''}`,
                value: n.current_tenant ? n.gpu_info!.total_slots : 0,
                max: n.gpu_info!.total_slots,
                helper: n.current_tenant
                  ? `tenant: ${n.current_tenant}`
                  : t('mec.node.unallocated'),
              }))}
            showValue
          />
        </Section>
      )}

      <Toolbar marginBottom="12px">
        <input
          placeholder={t('mec.node.filterPlaceholder')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          style={{ padding: '6px 10px', minWidth: '240px' }}
        />
      </Toolbar>

      {loading && !data && <div style={{ color: 'var(--text-secondary)' }}>{t('mec.state.loading')}</div>}

      <SortableTable<MecNode>
        data={nodes}
        filter={filter}
        defaultSortKey="name"
        rowKey={(n) => n.name}
        onRowClick={(n) => setSelected(n.name)}
        emptyMessage={t('mec.node.empty')}
        columns={[
          {
            key: 'name',
            header: t('mec.node.col.node'),
            accessor: (n) => n.name,
            render: (n) => <code>{n.name}</code>,
            sortable: true,
          },
          {
            key: 'status',
            header: t('mec.node.col.status'),
            accessor: (n) => n.status,
            render: (n) => <StatusBadge tone={n.status}>{n.status}</StatusBadge>,
            width: '100px',
            sortable: true,
          },
          {
            key: 'roles',
            header: t('mec.node.col.roles'),
            accessor: (n) => n.roles.join(','),
            render: (n) => (
              <span style={{ color: 'var(--text-secondary)' }}>
                {n.roles.join(', ') || 'worker'}
              </span>
            ),
            sortable: true,
          },
          {
            key: 'arch',
            header: 'Arch',
            accessor: (n) => n.architecture,
            sortable: true,
          },
          {
            key: 'cpu',
            header: 'CPU',
            accessor: (n) => parseFloat(n.capacity.cpu) || 0,
            render: (n) => n.capacity.cpu,
            align: 'right',
            sortable: true,
          },
          {
            key: 'mem',
            header: 'Memory',
            accessor: (n) => parseMemoryGi(n.capacity.memory),
            render: (n) => n.capacity.memory,
            align: 'right',
            sortable: true,
          },
          {
            key: 'gpu',
            header: 'GPU',
            accessor: (n) =>
              n.gpu_info ? `${n.gpu_info.model} ${n.gpu_info.total_slots}` : '',
            render: (n) =>
              n.gpu_info ? (
                <span>
                  <span style={{ color: 'var(--text-secondary)' }}>{n.gpu_info.model}</span>
                  <span style={{ margin: '0 4px', color: 'var(--border)' }}>·</span>
                  <span style={{ fontWeight: 600 }}>
                    {n.gpu_info.count}×({n.gpu_info.total_slots})
                  </span>
                </span>
              ) : (
                <span style={{ color: 'var(--border)' }}>-</span>
              ),
            sortable: true,
          },
          {
            key: 'mode',
            header: 'Mode',
            accessor: (n) => n.gpu_info?.mode || '',
            render: (n) =>
              n.gpu_info ? (
                <StatusBadge tone="info">{n.gpu_info.mode}</StatusBadge>
              ) : (
                <span style={{ color: 'var(--border)' }}>-</span>
              ),
            sortable: true,
          },
          {
            key: 'tenant',
            header: 'Tenant',
            accessor: (n) => n.current_tenant || '',
            render: (n) =>
              n.current_tenant ? (
                <StatusBadge tone="info">{n.current_tenant}</StatusBadge>
              ) : (
                <span style={{ color: 'var(--text-muted)' }}>{t('mec.node.unallocated')}</span>
              ),
            sortable: true,
          },
          {
            key: 'taints',
            header: 'Taints',
            accessor: (n) => n.taints.length,
            render: (n) =>
              n.taints.length > 0 ? (
                <span
                  title={n.taints
                    .map(
                      (t) =>
                        `${t.key}${t.value ? '=' + t.value : ''}:${t.effect}`,
                    )
                    .join('\n')}
                >
                  {n.taints.length}
                </span>
              ) : (
                <span style={{ color: 'var(--border)' }}>0</span>
              ),
            align: 'right',
            width: '70px',
            sortable: true,
          },
          {
            key: 'actions',
            header: '',
            accessor: () => '',
            sortable: false,
            width: '80px',
            render: (n) => (
              <button
                className="btn btn-secondary btn-small"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelected(n.name);
                }}
              >
                {t('mec.node.detail')}
              </button>
            ),
          },
        ]}
      />
    </PanelLayout>
  );
}
