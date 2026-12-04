import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { I18nProvider } from '../../i18n';
import { fetchWithRefresh, useApi } from '../../shared/api/useApi';
import UpdatePanel from './UpdatePanel';
import UpdateShow from './UpdateShow';
import { reloadPage } from './reloadPage';
import { demoAt } from './updateDemo';
import { MIN_DWELL_MS, plainError, truthOf } from './updatePlayback';
import { UpdateRun, UpdateStatus } from './updateTypes';

jest.mock('../../shared/api/useApi', () => ({ useApi: jest.fn(), apiPost: jest.fn(), fetchWithRefresh: jest.fn() }));
jest.mock('./reloadPage', () => ({ reloadPage: jest.fn() }));

const T0 = Date.parse('2026-12-04T10:15:00Z');
const at = (seconds: number) => new Date(T0 + seconds * 1000).toISOString().replace('.000Z', 'Z');
const ALL: [string, number][] = [['download', 0], ['verify', 5], ['backup', 5], ['switch', 6], ['restart', 6], ['health', 8]];
/** A run as the server reports it once it has reached `stage`. */
function run(stage: string, over: Partial<UpdateRun> = {}): UpdateRun {
  const upTo = ALL.findIndex(([name]) => name === stage);
  const seen = (upTo < 0 ? (stage === 'requested' ? [] : ALL) : ALL.slice(0, upTo + 1)).map(([name, s]) => ({ stage: name, at: at(s) }));
  const ended = ['done', 'failed', 'rolled_back'].includes(stage);
  return { action: 'update', stage, from: 'v1.0.1', to: 'v1.0.2', started_at: at(0), updated_at: at(ended ? 8 : 0), error: null, running: !ended, interrupted: false,
    requested_by: 'admin', stages: ended ? [...seen, { stage, at: at(8) }] : seen, ...over };
}

const confirm = jest.fn();
const background = jest.fn();
const view = (r: UpdateRun, away = false, lost = false) => (
  <I18nProvider><UpdateShow run={r} away={away} lost={lost} onConfirm={confirm} onBackground={background} /></I18nProvider>
);
// In steps, so that what one timer changes is on screen before the next is due.
const pass = async (ms: number) => {
  for (let left = ms; left > 0; left -= 100) await act(async () => { jest.advanceTimersByTime(Math.min(100, left)); });
};
const current = () => document.querySelector('.ushow-stop[aria-current="step"] .ushow-stop-name')?.textContent ?? null;
const dialog = () => screen.getByRole('dialog');

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  jest.setSystemTime(T0 + 9000);
  localStorage.clear();
  localStorage.setItem('nabiman_lang', 'ko');
  window.location.hash = '';
  (useApi as jest.Mock).mockReturnValue({ data: { entries: [] }, loading: false, error: null, refetch: jest.fn() });
});
afterEach(() => { jest.useRealTimers(); });

it('an update that was over in a blink is still played stage by stage, each for the minimum time, and ends on the success view', async () => {
  const shown = render(view(run('requested')));
  expect(dialog()).toHaveAttribute('aria-modal', 'true');
  expect(screen.getByRole('status')).toHaveTextContent('업데이트 프로그램을 시작하고 있습니다.');
  shown.rerender(view(run('done')));
  const seen: string[] = [];
  for (let i = 0; i < 80 && !screen.queryByRole('button', { name: '확인' }); i++) {
    const now = current();
    if (now) seen.push(now);
    await pass(100);
  }
  const order = ['받기', '서명 확인', '데이터 백업', '교체', '재시작', '정상 확인'];
  expect(seen.filter((name, i) => name !== seen[i - 1])).toEqual(order);
  for (const name of order) expect(seen.filter((s) => s === name).length * 100).toBeGreaterThanOrEqual(MIN_DWELL_MS);
  expect(screen.getByText('v1.0.2 설치 완료')).toBeInTheDocument();
  expect(screen.getByText('걸린 시간 8초')).toBeInTheDocument();
  // The real times, small, on the stops: five seconds to download, under one to verify.
  expect(screen.getByText('받기').closest('li')).toHaveTextContent('5초');
  expect(screen.getByText('서명 확인').closest('li')).toHaveTextContent('1초 미만');
  expect(document.querySelectorAll('.ushow-stop.is-done').length).toBe(6);
  expect(screen.getByRole('button', { name: '확인' })).toHaveFocus();
  expect(screen.queryByRole('button', { name: '배경에서 계속' })).not.toBeInTheDocument();
  expect(reloadPage).not.toHaveBeenCalled();
});

it('never shows a stage the real update has not reached', async () => {
  const shown = render(view(run('requested')));
  shown.rerender(view(run('verify')));
  await pass(20000);
  expect(current()).toBe('서명 확인');
  expect(screen.getByText('데이터 백업').closest('li')).toHaveClass('is-pending');
  expect(screen.queryByRole('button', { name: '확인' })).not.toBeInTheDocument();
  shown.rerender(view(run('backup')));
  // It has been on "verify" long enough: the next stage comes at once, and no further.
  await pass(1);
  expect(current()).toBe('데이터 백업');
  await pass(20000);
  expect(current()).toBe('데이터 백업');
});

it('the server going away is the restart stage, not an error, and the run goes on when it answers again', async () => {
  const shown = render(view(run('backup')));
  expect(current()).toBe('데이터 백업');
  shown.rerender(view(run('backup'), true));
  await pass(MIN_DWELL_MS);
  expect(current()).toBe('교체');
  await pass(MIN_DWELL_MS);
  expect(current()).toBe('재시작');
  expect(screen.getByRole('status')).toHaveTextContent('나비맨이 다시 시작하고 있습니다. 곧 자동으로 다시 연결됩니다.');
  await pass(60000);
  expect(current()).toBe('재시작');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  shown.rerender(view(run('done')));
  await pass(1);
  expect(current()).toBe('정상 확인');
  await pass(MIN_DWELL_MS);
  expect(screen.getByText('v1.0.2 설치 완료')).toBeInTheDocument();
});

it('not answering for too long says what to do, and closing goes back to the plain view', async () => {
  render(view(run('restart'), true, true));
  expect(screen.getByRole('alert')).toHaveTextContent('systemctl status nabiman');
  fireEvent.click(screen.getByRole('button', { name: '닫기' }));
  expect(background).toHaveBeenCalled();
});

it('a failed update ends without celebration: what stopped, that nothing changed, and the reason under "자세히"', async () => {
  const failed = run('failed', { stages: [{ stage: 'download', at: at(0) }, { stage: 'verify', at: at(5) }, { stage: 'failed', at: at(5) }],
    error: 'signature check failed: the archive does not match the signed SHA256SUMS' });
  const shown = render(view(run('download')));
  shown.rerender(view(failed));
  await pass(MIN_DWELL_MS);
  expect(current()).toBe('서명 확인');
  await pass(MIN_DWELL_MS);
  expect(screen.getByText('업데이트를 끝내지 못했습니다')).toBeInTheDocument();
  expect(screen.getByText('서명 확인 단계에서 멈췄습니다.')).toBeInTheDocument();
  expect(screen.getByText('설치된 버전은 v1.0.1 그대로입니다.')).toBeInTheDocument();
  const detail = screen.getByText('자세히').closest('details') as HTMLElement;
  expect(detail).not.toHaveAttribute('open');
  expect(detail).toHaveTextContent('signature check failed');
  expect(screen.getByText('서명 확인').closest('li')).toHaveClass('is-bad');
  expect(screen.queryByText(/설치 완료/)).not.toBeInTheDocument();
  expect(document.querySelector('.ushow-burst, .ushow-seal')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '확인' }));
  expect(confirm).toHaveBeenCalledTimes(1);
});

it('an update that rolled itself back says the previous version is running, with the snapshot and the reason', async () => {
  render(view(run('rolled_back', { snapshot: '/var/lib/nabiman-update/snapshots/pre-v1.0.2', error: 'v1.0.2 did not come up healthy within 60s; rolled back to v1.0.1, which answers' })));
  // Opened on a run that is already over: its end, at once.
  expect(screen.getByText('새 버전이 정상으로 올라오지 않아 이전 버전으로 되돌렸습니다')).toBeInTheDocument();
  expect(screen.getByText('지금은 이전 버전(v1.0.1)으로 동작하고 있습니다.')).toBeInTheDocument();
  expect(screen.getByText('/var/lib/nabiman-update/snapshots/pre-v1.0.2')).toBeInTheDocument();
  expect(dialog()).toHaveTextContent('did not come up healthy within 60s');
  expect(document.querySelector('.ushow-versions')).toHaveClass('is-undone');
  expect(screen.getByRole('button', { name: '확인' })).toHaveFocus();
});

it('a rollback asked for by the user gets the same view with its own three stages and words', async () => {
  const back = (stage: string, stages: string[]): UpdateRun => run(stage, { action: 'rollback', from: 'v1.0.2', to: 'v1.0.1', stages: stages.map((name, i) => ({ stage: name, at: at(i) })), updated_at: at(3) });
  const shown = render(view(back('switch', ['switch'])));
  expect(within(dialog()).getByRole('heading')).toHaveTextContent('이전 버전으로 되돌리기');
  expect(document.querySelectorAll('.ushow-stop').length).toBe(3);
  expect(screen.getByRole('status')).toHaveTextContent('이전 버전으로 교체하고 있습니다.');
  shown.rerender(view(back('done', ['switch', 'restart', 'health', 'done'])));
  await pass(MIN_DWELL_MS * 3);
  expect(screen.getByText('v1.0.1 버전으로 되돌렸습니다')).toBeInTheDocument();
});

it('Enter presses 확인, Escape closes nothing, and only "배경에서 계속" leaves a running update', async () => {
  const shown = render(view(run('download')));
  // The focus is inside the dialog but on no button, so Enter and Space start nothing.
  expect(dialog()).toContainElement(document.activeElement as HTMLElement);
  expect(document.activeElement?.tagName).not.toBe('BUTTON');
  fireEvent.keyDown(dialog(), { key: 'Escape' });
  fireEvent.keyDown(document.body, { key: 'Escape' });
  fireEvent.keyDown(document.body, { key: 'Enter' });
  expect(dialog()).toBeInTheDocument();
  expect(confirm).not.toHaveBeenCalled();
  expect(background).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '배경에서 계속' }));
  expect(background).toHaveBeenCalledTimes(1);

  shown.rerender(view(run('done')));
  await pass(MIN_DWELL_MS * 7);
  fireEvent.keyDown(document.body, { key: 'Enter' });
  expect(confirm).toHaveBeenCalledTimes(1);
  // Once is enough: a second Enter while the page reloads does nothing.
  fireEvent.keyDown(dialog(), { key: 'Enter' });
  expect(confirm).toHaveBeenCalledTimes(1);
});

it('with reduced motion there is no animated layer, and the same words', async () => {
  const media = window.matchMedia;
  window.matchMedia = ((query: string) => ({ matches: /reduce/.test(query), media: query, addEventListener: jest.fn(), removeEventListener: jest.fn() })) as unknown as typeof window.matchMedia;
  try {
    const shown = render(view(run('verify')));
    expect(document.querySelector('.ushow-field')).toBeNull();
    expect(document.querySelector('.ushow-scene')).toHaveClass('is-still');
    expect(document.querySelector('.is-animated')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('받은 패키지의 서명을 확인하고 있습니다.');
    shown.rerender(view(run('done')));
    await pass(MIN_DWELL_MS * 6);
    expect(document.querySelector('.ushow-burst')).toBeNull();
    expect(screen.getByText('v1.0.2 설치 완료')).toBeInTheDocument();
  } finally { window.matchMedia = media; }
});

it('an error that came as JSON is shown as its message, never as raw JSON', () => {
  render(view(run('failed', { stages: [{ stage: 'download', at: at(0) }, { stage: 'failed', at: at(2) }], error: '{"error":"no space left on device","code":28}' })));
  expect(dialog()).toHaveTextContent('no space left on device');
  expect(dialog().textContent).not.toMatch(/[{}]|"error"/);
  expect(plainError('{"detail":{"message":"x"},"n":1}')).toBe('x');
  expect(plainError('plain words')).toBe('plain words');
});

it('the truth of a run: where it is, and that an unreachable server is restarting', () => {
  expect(truthOf(run('requested'), false)).toMatchObject({ reached: -1, end: null });
  expect(truthOf(run('download'), true)).toMatchObject({ reached: 4, end: null });
  expect(truthOf(run('health'), true)).toMatchObject({ reached: 5, end: null });
  expect(truthOf(run('done'), false)).toMatchObject({ reached: 5, end: 'done' });
  expect(truthOf(run('backup', { running: false, interrupted: true }), false)).toMatchObject({ reached: 2, end: 'failed' });
  // The demo follows the measured timing: away for two seconds in the middle, done just under ten.
  expect(demoAt('update', T0, 8000)).toMatchObject({ away: true, run: { stage: 'restart', running: true } });
  expect(demoAt('update', T0, 10000)).toMatchObject({ away: false, run: { stage: 'done', running: false } });
});

describe('in the update tab', () => {
  const status = (over: Partial<UpdateStatus> = {}): UpdateStatus => ({
    current: { version: 'v1.0.2', commit: 'af18629abcde', data_format: 1, arch: 'x86_64' },
    install: { mode: 'packaged', reason: 'packaged', run_mode: 'service', key: null, key_error: null, docs: 'docs/release/README.md' },
    check: { enabled: true, source: null, last: null }, latest: null, components: [],
    apply: { available: false, blockers: [] }, rollback: { available: false, blockers: [] }, installed_versions: [], progress: null, last_run: null, ...over,
  });
  const answer = (data: UpdateStatus) => (fetchWithRefresh as jest.Mock).mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: true, data, message: 'OK' }) });
  const open = async () => {
    const shown = render(<I18nProvider><UpdatePanel /></I18nProvider>);
    await act(async () => {});
    return shown;
  };

  it('a run that ended a moment ago is shown at its end; 확인 reloads the page, and after that it does not come back', async () => {
    answer(status({ last_run: run('done') }));
    const first = await open();
    expect(within(dialog()).getByText('v1.0.2 설치 완료')).toBeInTheDocument();
    expect(reloadPage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(reloadPage).toHaveBeenCalledTimes(1);
    first.unmount();
    await open();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('an old run does not open the view, and a run found in progress opens it where the run is', async () => {
    answer(status({ last_run: run('done', { started_at: at(-3600), updated_at: at(-3590) }) }));
    const first = await open();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    first.unmount();
    answer(status({ progress: run('switch') }));
    await open();
    expect(current()).toBe('교체');
    expect(document.querySelectorAll('.ushow-stop.is-done').length).toBe(3);
    // Leaving it: the plain list is still there, and still following.
    fireEvent.click(screen.getByRole('button', { name: '배경에서 계속' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.querySelector('.update-stage[aria-current="step"]')).toHaveTextContent('교체');
  });

  it('the preview in the address plays for an unrestricted administrator only, and never touches the server', async () => {
    answer(status());
    window.location.hash = '#system/systemUpdate?demo=failed';
    const asUser = (role: string) => (useApi as jest.Mock).mockImplementation((path: string) => ({ loading: false, error: null, refetch: jest.fn(),
      data: path === '/api/users/me' ? { role, scope_restricted: false, memberships: [] } : { entries: [] } }));
    asUser('operator');
    const first = await open();
    await pass(4000);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    first.unmount();
    asUser('admin');
    await open();
    expect(screen.getByRole('status')).toHaveTextContent('업데이트 프로그램을 시작하고 있습니다.');
    await pass(12000);
    expect(screen.getByText('업데이트를 끝내지 못했습니다')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe('#system/systemUpdate');
    expect(localStorage.getItem('nabiman_update_ack')).toBeNull();
    expect((fetchWithRefresh as jest.Mock).mock.calls.every(([url]) => url === '/api/system/update')).toBe(true);
  });
});
