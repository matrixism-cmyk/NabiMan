import React from 'react';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import MecNotice, { ReadOnlyBadge, WriteArea } from './MecNotice';
import PanelLayout, { ErrorBanner } from './PanelLayout';
import { expectNoRawJson, health, serve, show } from '../mecTestApi';

jest.mock('../../../shared/api/useApi', () => ({ fetchWithRefresh: jest.fn() }));

const rancherOff = { system: 'rancher', reason: 'not_configured' as const, message: 'unavailable: rancher: configure URL and token', code: 'UNAVAILABLE', status: 503 };

it('says which system is not connected, what that means here, and where an admin connects it', async () => {
  serve({});
  show(<MecNotice issue={rancherOff} whole />);
  expect(screen.getByText('Rancher 연결이 설정되지 않았습니다.')).toBeInTheDocument();
  expect(screen.getByText('이 화면은 Rancher 연결이 있어야 볼 수 있습니다.')).toBeInTheDocument();
  const link = await screen.findByRole('link', { name: 'MEC 설정에서 연결하기' });
  expect(link).toHaveAttribute('href', '#mec/mecSettings');
  // A state, not an alarm: no retry, no technical text.
  expect(screen.getByRole('status')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '다시 시도' })).not.toBeInTheDocument();
  expect(document.body.textContent).not.toContain('configure URL and token');
});

it('gives an account that cannot change settings no link, only who can', async () => {
  const calls = serve({}, 'operator');
  show(<MecNotice issue={rancherOff} meaning="AXGATE 연결이 없어 NAT·공인 IP 항목은 비어 있습니다." />);
  await waitFor(() => expect(calls.some((c) => c.path === '/api/users/me')).toBe(true));
  expect(screen.getByText('AXGATE 연결이 없어 NAT·공인 IP 항목은 비어 있습니다.')).toBeInTheDocument();
  expect(await screen.findByText('연결은 관리자가 MEC 설정에서 할 수 있습니다.')).toBeInTheDocument();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
});

it('for a system that failed: a short sentence, a retry, and the technical text folded away', () => {
  serve({});
  const retry = jest.fn();
  show(<MecNotice issue={{ system: 'axgate', reason: 'unreachable', message: 'upstream axgate error: ssh: connection timed out', code: 'UPSTREAM_ERROR', status: 502 }} onRetry={retry} />);
  expect(screen.getByRole('alert')).toHaveTextContent('AXGATE에 연결하지 못했습니다.');
  fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
  expect(retry).toHaveBeenCalledTimes(1);
  const details = screen.getByText('자세히').closest('details')!;
  expect(details).not.toHaveAttribute('open');
  expect(details).toHaveTextContent('HTTP 502 · UPSTREAM_ERROR · upstream axgate error: ssh: connection timed out');
});

it('an error it knows nothing about still gets a plain sentence', () => {
  serve({});
  show(<MecNotice issue={{ message: 'HTTP 500', status: 500 }} onRetry={() => {}} />);
  expect(screen.getByRole('alert')).toHaveTextContent('정보를 불러오지 못했습니다.');
  expect(screen.getByText('자세히').closest('details')).toHaveTextContent('HTTP 500');
});

it('renders nothing without an issue', () => {
  serve({});
  const { container } = show(<MecNotice issue={null} />);
  expect(container).toBeEmptyDOMElement();
});

it('ErrorBanner never prints a response body handed to it as text', () => {
  serve({});
  const body = JSON.stringify({ data: null, meta: { timestamp: 't', request_id: 'req-1a2b3c4d' }, error: { code: 'UNAVAILABLE', message: 'unavailable: axgate: configure SSH connection credentials', details: { kind: 'UNAVAILABLE', system: 'axgate', reason: 'not_configured' } } });
  show(<ErrorBanner error={body} />);
  expect(screen.getByText('AXGATE 연결이 설정되지 않았습니다.')).toBeInTheDocument();
  expectNoRawJson();
});

describe('read-only cluster connection', () => {
  const page = (
    <PanelLayout title="노드">
      <WriteArea><button>라벨 저장</button></WriteArea>
    </PanelLayout>
  );

  it('shows the badge beside the title and disables what is inside a write area', async () => {
    serve({ '/api/mec/v1/health/summary': health(false) });
    show(page);
    const badge = await screen.findByText('읽기 전용 연결');
    expect(badge.closest('h2')).toHaveTextContent('노드');
    expect(badge).toHaveAttribute('title', '이 나비맨은 클러스터를 읽기 전용으로 연결해 변경할 수 없습니다.');
    expect(screen.getByRole('button', { name: '라벨 저장' })).toBeDisabled();
    expect(screen.getAllByText('이 나비맨은 클러스터를 읽기 전용으로 연결해 변경할 수 없습니다.').length).toBeGreaterThan(0);
  });

  it.each([[true], [null]])('no badge and nothing disabled when can_write is %s', async (canWrite) => {
    const calls = serve({ '/api/mec/v1/health/summary': health(canWrite) });
    show(<>{page}<ReadOnlyBadge /></>);
    await waitFor(() => expect(calls.some((c) => c.path.includes('/health/summary'))).toBe(true));
    await waitFor(() => expect(calls.some((c) => c.path === '/api/users/me')).toBe(true));
    expect(screen.queryByText('읽기 전용 연결')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '라벨 저장' })).toBeEnabled();
  });

  it('asks the health summary once for every page on screen', async () => {
    const calls = serve({ '/api/mec/v1/health/summary': health(false) });
    show(<>{page}{page}<ReadOnlyBadge /></>);
    expect((await screen.findAllByText('읽기 전용 연결')).length).toBe(3);
    expect(calls.filter((c) => c.path.includes('/health/summary')).map((c) => c.path)).toEqual(['/api/mec/v1/health/summary?scope=kubernetes']);
  });
});
