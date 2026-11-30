import { MecApiError, issueFromResponse, issueOf, issueText, mecErrorText } from '../mecError';
import { fetchWithRefresh } from '../../../shared/api/useApi';
import { mecGet, mecPost } from '../useMecApi';
import translations from '../../../i18n/translations';

jest.mock('../../../shared/api/useApi', () => ({ fetchWithRefresh: jest.fn() }));
const fetchMock = fetchWithRefresh as jest.Mock;
const t = (key: string, vars: Record<string, string | number> = {}) =>
  Object.entries(vars).reduce((s, [k, v]) => s.split(`{${k}}`).join(String(v)), translations[key]?.ko ?? key);
const envelope = (code: string, message: string, details: object = {}) =>
  JSON.stringify({ data: null, meta: { timestamp: 't', request_id: 'req-1' }, error: { code, message, details: { kind: code, ...details } } });

it('reads system and reason out of a single-system 503', () => {
  const issue = issueFromResponse(503, envelope('UNAVAILABLE', 'unavailable: rancher: configure URL and token', { system: 'rancher', reason: 'not_configured' }));
  expect(issue).toEqual({ message: 'unavailable: rancher: configure URL and token', code: 'UNAVAILABLE', system: 'rancher', reason: 'not_configured', status: 503 });
  expect(issueText(issue, t)).toBe('Rancher 연결이 설정되지 않았습니다.');
});

it.each(['<html><body>502 Bad Gateway</body></html>', '', '{"unexpected":true}'])('reduces a body that is not ours to its status: %j', (body) => {
  expect(issueFromResponse(502, body)).toEqual({ message: 'HTTP 502', status: 502 });
});

it('ignores a reason it does not know', () => {
  expect(issueFromResponse(503, envelope('UNAVAILABLE', 'm', { system: 'harbor', reason: 'on_fire' })).reason).toBeUndefined();
});

it('a failed request throws its message, never its body', async () => {
  fetchMock.mockResolvedValue(new Response(envelope('UNAVAILABLE', 'unavailable: axgate: configure SSH connection credentials', { system: 'axgate', reason: 'not_configured' }), { status: 503 }));
  const e = await mecGet('/api/mec/v1/firewall/nat-rules').catch((x) => x);
  expect(e).toBeInstanceOf(MecApiError);
  expect(e.message).toBe('unavailable: axgate: configure SSH connection credentials');
  expect(e.message).not.toContain('{');
  expect(e.issue).toMatchObject({ system: 'axgate', reason: 'not_configured', status: 503, write: false });
});

describe('a write the cluster refuses (403 forbidden)', () => {
  const words = 'namespaces is forbidden: User "system:serviceaccount:nabi:default" cannot create resource "namespaces" in API group "" at the cluster scope';
  beforeEach(() => fetchMock.mockResolvedValue(new Response(envelope('FORBIDDEN_UPSTREAM', `kubernetes refused the request: ${words}`, { system: 'kubernetes', reason: 'forbidden' }), { status: 403 })));

  it('is said plainly, without the cluster\'s quoted text', async () => {
    const e = await mecPost('/api/mec/v1/tenants', { id: 'x' }).catch((x) => x);
    expect(e.issue).toMatchObject({ code: 'FORBIDDEN_UPSTREAM', write: true });
    const said = mecErrorText(e, t);
    expect(said).toBe('이 나비맨은 클러스터를 읽기 전용으로 연결해 변경할 수 없습니다.');
    expect(said).not.toContain('forbidden');
  });

  it('a refused read is not called a read-only connection', async () => {
    const e = await mecGet('/api/mec/v1/nodes').catch((x) => x);
    expect(mecErrorText(e, t)).toBe('Kubernetes에서 이 요청을 허용하지 않았습니다.');
  });
});

it('the MEC read-only switch has its own sentence', () => {
  expect(issueText({ code: 'MEC_READ_ONLY', message: 'NabiMan is running in MEC read-only mode.', status: 403, write: true }, t))
    .toBe('MEC 읽기 전용 모드로 실행 중이라 변경할 수 없습니다.');
});

it('recovers the message from a body an older caller threw as text', () => {
  const issue = issueOf(new Error(envelope('UPSTREAM_ERROR', 'upstream harbor error: 500', { system: 'harbor', reason: 'unreachable' })));
  expect(issueText(issue, t)).toBe('Harbor에 연결하지 못했습니다.');
  expect(issueOf(new Error('plain')).message).toBe('plain');
  expect(issueOf('text').message).toBe('text');
  expect(mecErrorText(new Error('invalid input: name'), t)).toBe('invalid input: name');
});

it('a change refused by the AXGATE read-only switch says so', async () => {
  fetchMock.mockResolvedValue(new Response(envelope('FORBIDDEN_UPSTREAM', 'axgate refused the request: AXGATE is connected read-only (NABIMAN_MEC_AXGATE_READ_ONLY); no change was sent', { system: 'axgate', reason: 'forbidden' }), { status: 403 }));
  const e = await mecPost('/api/mec/v1/firewall/nat-rules', {}).catch((x) => x);
  expect(mecErrorText(e, t)).toBe('AXGATE를 읽기 전용으로 연결해 방화벽 설정을 변경할 수 없습니다.');
});
