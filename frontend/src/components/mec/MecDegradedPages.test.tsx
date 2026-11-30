import React from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import MecDashboardPanel from './MecDashboardPanel';
import MecUsersPanel from './MecUsersPanel';
import MecFirewallPanel from './MecFirewallPanel';
import MecStoragePanel from './MecStoragePanel';
import TenantsPanel from './TenantsPanel';
import MecIngressPanel from './MecIngressPanel';
import MecNodesPanel from './MecNodesPanel';
import { expectNoRawJson, failed, health, notConfigured, ok, serve, show, unreachable } from './mecTestApi';

jest.mock('../../shared/api/useApi', () => ({ fetchWithRefresh: jest.fn() }));

const axgateOff = notConfigured('axgate', 'configure SSH connection credentials');
const rancherOff = notConfigured('rancher', 'configure URL and token');
const harborOff = notConfigured('harbor', 'configure URL and credentials');
const card = (label: string) => screen.getByText(label).parentElement!.parentElement!;

describe('MEC dashboard', () => {
  const summary = {
    tenants: { active: 2, total: 3 },
    nodes: { ready: 6, total: 7 },
    gpu: { total_slots: 8, allocated_slots: 5, available_slots: 3 },
    network: { lb_services: 4, public_ips_assigned: null },
    firewall: { nat_rules: null, security_policies: null },
    unavailable: [{ system: 'axgate', reason: 'not_configured', message: 'unavailable: axgate: configure SSH connection credentials' }],
  };

  it('shows everything Kubernetes answers for, and "not connected" where AXGATE would be', async () => {
    serve({ '/api/mec/v1/dashboard/summary': ok(summary), '/api/mec/v1/dashboard/activity': ok([]) });
    show(<MecDashboardPanel />);
    expect(await screen.findByText('AXGATE 연결이 설정되지 않았습니다.')).toBeInTheDocument();
    expect(screen.getByText('AXGATE 연결이 없어 NAT·공인 IP 항목은 비어 있습니다.')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'MEC 설정에서 연결하기' })).toHaveAttribute('href', '#mec/mecSettings');
    // Kubernetes' cards have their numbers.
    await waitFor(() => expect(card('노드 Ready')).toHaveTextContent('/ 7'));
    expect(card('LB Services')).toHaveTextContent('공인 IP는 AXGATE 연결 필요');
    // AXGATE's card says so instead of a number.
    expect(card('NAT 규칙')).toHaveTextContent('연결 안 됨');
    expect(card('NAT 규칙')).toHaveTextContent('AXGATE 연결 필요');
    expect(card('NAT 규칙')).not.toHaveTextContent('0');
    expectNoRawJson();
  });

  it('with AXGATE connected there is no notice and the NAT card has its number', async () => {
    serve({
      '/api/mec/v1/dashboard/summary': ok({ ...summary, network: { lb_services: 4, public_ips_assigned: 9 }, firewall: { nat_rules: 12, security_policies: 30 }, unavailable: [] }),
      '/api/mec/v1/dashboard/activity': ok([]),
    });
    show(<MecDashboardPanel />);
    await waitFor(() => expect(card('NAT 규칙')).toHaveTextContent('보안 정책 30'));
    expect(screen.queryByText(/연결이 설정되지 않았습니다/)).not.toBeInTheDocument();
    expect(card('LB Services')).toHaveTextContent('공인 IP 할당 9개');
  });

  it('Kubernetes itself away is one clear notice with a retry, not a body dump', async () => {
    const calls = serve({
      '/api/mec/v1/dashboard/summary': unreachable('kubernetes', 'ServiceError: client error (Connect)'),
      '/api/mec/v1/dashboard/activity': ok([]),
    });
    show(<MecDashboardPanel />);
    expect(await screen.findByText('Kubernetes에 연결하지 못했습니다.')).toBeInTheDocument();
    expect(screen.getByText('자세히').closest('details')).toHaveTextContent('upstream kubernetes error: ServiceError: client error (Connect)');
    expectNoRawJson();
    const before = calls.filter((c) => c.path.endsWith('/dashboard/summary')).length;
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    await waitFor(() => expect(calls.filter((c) => c.path.endsWith('/dashboard/summary')).length).toBe(before + 1));
  });
});

describe('users (Rancher)', () => {
  it('says the page needs Rancher and turns the add button off with the reason', async () => {
    serve({ '/api/mec/v1/users': rancherOff });
    show(<MecUsersPanel />);
    expect(await screen.findByText('Rancher 연결이 설정되지 않았습니다.')).toBeInTheDocument();
    expect(screen.getByText('이 화면은 Rancher 연결이 있어야 볼 수 있습니다.')).toBeInTheDocument();
    const add = screen.getByRole('button', { name: /사용자/ });
    expect(add).toBeDisabled();
    expect(add).toHaveAttribute('title', 'Rancher 연결이 없어 사용할 수 없습니다.');
    expectNoRawJson();
  });

  it('with Rancher answering the add button works', async () => {
    serve({ '/api/mec/v1/users': ok([{ id: 'u-1', username: 'kim', enabled: true, must_change_password: false }]) });
    show(<MecUsersPanel />);
    expect(await screen.findByText('kim')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /\+ .*사용자|사용자 추가/ })).toBeEnabled();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

describe('AXGATE firewall', () => {
  it('one notice for both lists, cards without numbers, and the add-rule button off', async () => {
    serve({ '/api/mec/v1/firewall/nat-rules': axgateOff, '/api/mec/v1/firewall/public-ips': axgateOff });
    show(<MecFirewallPanel />);
    expect(await screen.findByText('AXGATE 연결이 설정되지 않았습니다.')).toBeInTheDocument();
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByText('이 화면은 AXGATE 연결이 있어야 볼 수 있습니다.')).toBeInTheDocument();
    const add = screen.getByRole('button', { name: /NAT/ });
    expect(add).toBeDisabled();
    expect(add).toHaveAttribute('title', 'AXGATE 연결이 없어 사용할 수 없습니다.');
    expect(card('공인 IP 할당')).toHaveTextContent('연결 안 됨');
    expect(card('공인 IP 할당')).not.toHaveTextContent('0');
    expectNoRawJson();
  });

  it('an AXGATE that is set up but not answering gets a retry and folded details', async () => {
    const down = unreachable('axgate', 'ssh: connection timed out');
    serve({ '/api/mec/v1/firewall/nat-rules': down, '/api/mec/v1/firewall/public-ips': down });
    show(<MecFirewallPanel />);
    expect(await screen.findByText('AXGATE에 연결하지 못했습니다.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /NAT/ })).toBeDisabled();
    expectNoRawJson();
  });
});

describe('AXGATE connected read-only (mec_axgate_read_only)', () => {
  const why = 'AXGATE를 읽기 전용으로 연결해 방화벽 설정을 변경할 수 없습니다.';
  const rule = { id: 'nat-10', from_zone: 'untrust', to_zone: 'trust', rule_type: 'dnat', label: 'web', source: { any: true }, destination: ['192.0.2.20/32'], service_groups: ['TCP_443'], translated_to: '10.0.0.20', enabled: true, hits: 0, created_at: '2026-11-01T00:00:00Z' };
  const ips = [{ ip: '192.0.2.20', status: 'assigned' }, { ip: '192.0.2.21', status: 'available' }];
  const routes = { '/api/mec/v1/firewall/nat-rules': ok([rule]), '/api/mec/v1/firewall/public-ips': ok(ips) };

  it('shows the rules, a badge by the title, and every control that changes the firewall off', async () => {
    const calls = serve({ ...routes, '/api/mec/v1/health/summary': health(true, true) });
    show(<MecFirewallPanel />);
    const badge = await screen.findByText('읽기 전용 연결');
    expect(badge.closest('h2')).toHaveTextContent('AXGATE');
    expect(badge).toHaveAttribute('title', why);
    expect(await screen.findByText('nat-10')).toBeInTheDocument();
    const controls = [
      screen.getByRole('button', { name: /\+ NAT/ }),
      ...within(screen.getByText('nat-10').closest('tr')!).getAllByRole('button'),
      ...within(screen.getByText('192.0.2.20').closest('tr')!).getAllByRole('button'),
      ...within(screen.getByText('192.0.2.21').closest('tr')!).getAllByRole('button'),
    ];
    expect(controls).toHaveLength(4);
    controls.forEach((b) => { expect(b).toBeDisabled(); expect(b).toHaveAttribute('title', why); });
    // It learns this without the full health check, which would log in to the firewall.
    expect(calls.filter((c) => c.path.includes('/health/summary')).map((c) => c.path)).toEqual(['/api/mec/v1/health/summary?scope=kubernetes']);
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('an ordinary AXGATE connection has no badge and working controls, even on a read-only cluster', async () => {
    serve({ ...routes, '/api/mec/v1/health/summary': health(false, false) });
    show(<MecFirewallPanel />);
    expect(await screen.findByText('nat-10')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /\+ NAT/ })).toBeEnabled());
    expect(screen.queryByText('읽기 전용 연결')).not.toBeInTheDocument();
    expect(within(screen.getByText('nat-10').closest('tr')!).getByRole('button')).toBeEnabled();
  });
});

describe('storage', () => {
  const pvc = { namespace: 'team-a', name: 'data-0', phase: 'Bound', storage_request: '10Gi', storage_class: 'longhorn', access_modes: ['ReadWriteOnce'], age_seconds: 90 };

  it('keeps LB pools and PVCs and marks only the Harbor part as not connected', async () => {
    serve({ '/api/mec/v1/network/lb-pools': ok([]), '/api/mec/v1/storage/pvcs': ok([pvc]), '/api/mec/v1/storage/harbor/projects': harborOff });
    show(<MecStoragePanel />);
    expect(await screen.findByText('data-0')).toBeInTheDocument();
    expect(await screen.findByText('Harbor 연결이 설정되지 않았습니다.')).toBeInTheDocument();
    expect(screen.getByText('Harbor 연결이 없어 프로젝트 목록은 비어 있습니다.')).toBeInTheDocument();
    expect(screen.getAllByRole('status')).toHaveLength(1);
    const create = screen.getByRole('button', { name: /프로젝트/ });
    expect(create).toBeDisabled();
    expect(create).toHaveAttribute('title', 'Harbor 연결이 없어 사용할 수 없습니다.');
    expect(screen.getByRole('heading', { level: 2 }).parentElement).toHaveTextContent('Harbor 연결 안 됨');
    expectNoRawJson();
  });

  it('shows a PVC failure instead of an empty table', async () => {
    serve({ '/api/mec/v1/network/lb-pools': ok([]), '/api/mec/v1/storage/pvcs': unreachable('kubernetes', 'timeout'), '/api/mec/v1/storage/harbor/projects': ok([]) });
    show(<MecStoragePanel />);
    expect(await screen.findByText('Kubernetes에 연결하지 못했습니다.')).toBeInTheDocument();
    expectNoRawJson();
  });
});

describe('read-only cluster connection', () => {
  it('tenants: badge by the title, and the new-tenant button off with the explanation', async () => {
    serve({ '/api/mec/v1/health/summary': health(false), '/api/mec/v1/tenants': ok([]) });
    show(<TenantsPanel />);
    const badge = await screen.findByText('읽기 전용 연결');
    expect(badge.closest('h2')).toBeInTheDocument();
    const create = screen.getByRole('button', { name: /테넌트/ });
    expect(create).toBeDisabled();
    expect(create).toHaveAttribute('title', '이 나비맨은 클러스터를 읽기 전용으로 연결해 변경할 수 없습니다.');
  });

  it('ingress: add and delete are off', async () => {
    serve({
      '/api/mec/v1/health/summary': health(false),
      '/api/mec/v1/network/ingresses': ok([{ namespace: 'team-a', name: 'web', class: 'nginx', hosts: ['a.example'], paths: [], age_seconds: 5 }]),
    });
    show(<MecIngressPanel />);
    await screen.findByText('읽기 전용 연결');
    const row = (await screen.findByText('web')).closest('tr')!;
    expect(within(row).getByRole('button')).toBeDisabled();
    expect(screen.getByRole('button', { name: /Ingress/ })).toBeDisabled();
  });

  it('a connection that may write shows no badge and leaves the buttons on', async () => {
    const calls = serve({ '/api/mec/v1/tenants': ok([]) });
    show(<TenantsPanel />);
    await waitFor(() => expect(calls.some((c) => c.path.includes('/health/summary'))).toBe(true));
    await screen.findByRole('button', { name: /테넌트/ });
    expect(screen.queryByText('읽기 전용 연결')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /테넌트/ })).toBeEnabled();
  });
});

it('a page that was fine before shows a refused read plainly too', async () => {
  serve({ '/api/mec/v1/nodes': failed(403, 'FORBIDDEN_UPSTREAM', 'kubernetes refused the request: nodes is forbidden: User "system:serviceaccount:nabi:default" cannot list resource "nodes"', { system: 'kubernetes', reason: 'forbidden' }) });
  show(<MecNodesPanel />);
  expect(await screen.findByText('Kubernetes에서 이 요청을 허용하지 않았습니다.')).toBeInTheDocument();
  expectNoRawJson();
});
