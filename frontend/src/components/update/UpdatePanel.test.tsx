import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '../../i18n';
import { apiPost, fetchWithRefresh, useApi } from '../../shared/api/useApi';
import UpdatePanel from './UpdatePanel';
import { POLL_MS } from './useUpdateStatus';
import { UpdateRun, UpdateStatus } from './updateTypes';

jest.mock('../../shared/api/useApi', () => ({ useApi: jest.fn(), apiPost: jest.fn(), fetchWithRefresh: jest.fn() }));

const NOTES = '### 수정\n- **오래된 배포판**(Ubuntu 22.04)에서 실행됩니다. [문서](docs/release/README.md) [사이트](https://example.com/x)\n- `nabiman-update`가 단계마다 기록합니다.\n\n<script>window.pwned = 1</script><img src=x onerror="window.pwned = 2">';

function status(over: Partial<UpdateStatus> = {}): UpdateStatus {
  return {
    current: { version: 'v1.0.0', commit: 'c554500abcde', data_format: 1, arch: 'x86_64' },
    install: { mode: 'packaged', reason: 'packaged', run_mode: 'service', key: { source: 'installed', id: '8C5B36F7B0758512' }, key_error: null, docs: 'docs/release/README.md' },
    check: { enabled: true, source: 'https://github.com/matrixism-cmyk/NabiMan/releases', last: { checked_at: '2026-12-02T09:10:00Z', ok: true, outcome: 'available', message: 'v1.0.1 is available' } },
    latest: { version: 'v1.0.1', released_at: '2026-12-02T09:00:00Z', min_upgrade_from: 'v1.0.0', channel: 'stable', newer: true },
    components: [{ id: 'core', installed: 'v1.0.0', latest: 'v1.0.1', status: 'update_available', restart: 'service',
      data_format: { installed: 1, latest: 1, changes: false }, notes_ko: NOTES, notes_en: '', artifact: { file: 'nabiman-linux-x86_64.tar.gz', sha256: 'a'.repeat(64), size: 41000000 } }],
    apply: { available: true, blockers: [] },
    rollback: { available: true, blockers: [], to: 'v0.9.0' },
    installed_versions: [{ version: 'v1.0.0', current: true, previous: false }, { version: 'v0.9.0', current: false, previous: true }],
    progress: null, last_run: null,
    ...over,
  };
}
const run = (over: Partial<UpdateRun> = {}): UpdateRun => ({
  action: 'update', stage: 'download', from: 'v1.0.0', to: 'v1.0.1', started_at: '2026-12-02T09:20:00Z', updated_at: '2026-12-02T09:20:05Z',
  error: null, running: true, interrupted: false, requested_by: 'admin', stages: [{ stage: 'download', at: '2026-12-02T09:20:00Z' }], ...over,
});
const blocked = (code: string, detail = 'server detail') => ({ available: false, blockers: [{ code, detail }] });

const answers = (...list: (UpdateStatus | Error)[]) => {
  const mock = fetchWithRefresh as jest.Mock;
  mock.mockReset();
  for (const item of list) {
    if (item instanceof Error) mock.mockRejectedValueOnce(item);
    else mock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ success: true, data: item, message: 'OK' }) });
  }
  const last = list[list.length - 1];
  if (!(last instanceof Error)) mock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: true, data: last, message: 'OK' }) });
};
const show = async (lang = 'ko') => {
  localStorage.setItem('nabiman_lang', lang);
  render(<I18nProvider><UpdatePanel /></I18nProvider>);
  await screen.findByRole('heading', { level: 2 });
};
const tick = async () => { await act(async () => { jest.advanceTimersByTime(POLL_MS); }); };

beforeEach(() => {
  jest.clearAllMocks();
  (useApi as jest.Mock).mockReturnValue({ data: { entries: [] }, loading: false, error: null, refetch: jest.fn() });
  window.confirm = jest.fn(() => true);
  delete (window as unknown as { pwned?: number }).pwned;
});
afterEach(() => { jest.useRealTimers(); });

it('a packaged install shows the component row, the notes as text only, and the update button', async () => {
  answers(status());
  await show();
  const row = screen.getByRole('row', { name: /코어/ });
  expect(within(row).getByText('v1.0.0')).toBeInTheDocument();
  expect(within(row).getByText('v1.0.1')).toBeInTheDocument();
  expect(within(row).getByText('업데이트 있음')).toBeInTheDocument();
  expect(within(row).getByRole('button', { name: '지금 업데이트' })).toBeEnabled();
  expect(screen.getByText('패키지 설치')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('새 버전이 있습니다: v1.0.1');
  // The changelog: markdown as elements, anything that looks like HTML as its own characters.
  expect(screen.getByRole('heading', { level: 4, name: '수정' })).toBeInTheDocument();
  expect(screen.getByText('오래된 배포판').tagName).toBe('STRONG');
  expect(screen.getByText('nabiman-update').tagName).toBe('CODE');
  expect(screen.getByRole('link', { name: '사이트' })).toHaveAttribute('href', 'https://example.com/x');
  expect(screen.queryByRole('link', { name: '문서' })).not.toBeInTheDocument();
  expect(screen.getByText(/<script>window\.pwned = 1<\/script>/)).toBeInTheDocument();
  expect(document.querySelector('.update-notes script, .update-notes img')).toBeNull();
  expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
  expect(screen.getByRole('button', { name: /이전 버전으로 되돌리기 \(v0\.9\.0\)/ })).toBeEnabled();
});

it('a source install explains why there is no button and how to move to a package install', async () => {
  answers(status({ install: { ...status().install, mode: 'source', reason: 'not_versioned', run_mode: 'root' }, apply: blocked('source_install'), rollback: blocked('source_install'), installed_versions: [] }));
  await show();
  expect(screen.queryByRole('button', { name: '지금 업데이트' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /되돌리기/ })).not.toBeInTheDocument();
  const note = screen.getByRole('note');
  expect(note).toHaveTextContent('여기에서는 설치할 수 없습니다');
  expect(note).toHaveTextContent('릴리스 패키지로 설치한 서버가 아닙니다.');
  expect(note).toHaveTextContent('docs/release/README.md');
  expect(screen.getAllByText('소스 빌드 설치').length).toBeGreaterThan(0);
});

it('the development server shows the notice and the list only', async () => {
  answers(status({ install: { ...status().install, mode: 'dev', reason: 'no_systemd', run_mode: 'root', key: { source: 'built_in', id: 'X' } }, apply: blocked('dev_install'), rollback: blocked('dev_install'), installed_versions: [] }));
  await show();
  expect(screen.queryByRole('button', { name: '지금 업데이트' })).not.toBeInTheDocument();
  expect(screen.getAllByText('개발 서버: 직접 배포').length).toBeGreaterThanOrEqual(2);
  expect(screen.getByRole('note')).toHaveTextContent('새 버전 알림과 목록만 표시합니다');
  expect(screen.getByRole('row', { name: /코어/ })).toHaveTextContent('v1.0.1');
  expect(screen.getByRole('button', { name: '지금 확인' })).toBeEnabled();
});

it('a packaged install that is neither root nor has the helper keeps the button off and says what to do', async () => {
  answers(status({ install: { ...status().install, run_mode: 'root' }, apply: blocked('no_helper'), rollback: blocked('no_helper') }));
  await show();
  expect(screen.getByRole('button', { name: '지금 업데이트' })).toBeDisabled();
  expect(screen.getByRole('note')).toHaveTextContent('sudo nabiman-update');
  expect(screen.getByRole('button', { name: /이전 버전으로 되돌리기/ })).toBeDisabled();
});

it('a refused index is shown as refused, with the server detail, in the chosen language', async () => {
  const refused = { checked_at: '2026-12-02T09:10:00Z', ok: false, outcome: 'tampered', message: 'The release index does not match its signature (changed after it was signed); it was not read' };
  answers(status({ latest: null, components: [{ ...status().components[0], latest: null, status: 'unknown', notes_ko: '' }], apply: blocked('no_release'), check: { ...status().check, last: null } }));
  await show('en');
  expect(screen.getByText('Not checked yet')).toBeInTheDocument();
  (apiPost as jest.Mock).mockResolvedValue({ success: true, message: 'OK', data: status({ latest: null, components: [{ ...status().components[0], latest: null, status: 'unknown' }], apply: blocked('no_release'), check: { ...status().check, last: refused } }) });
  fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
  const alert = await screen.findByRole('alert');
  expect(apiPost).toHaveBeenCalledWith('/api/system/update/check', {});
  expect(alert).toHaveTextContent('The release information was changed after it was signed. It was refused.');
  expect(alert).toHaveTextContent('does not match its signature');
  expect(screen.queryByRole('button', { name: 'Update now' })).not.toBeInTheDocument();
});

it('updating asks first, shows the stages, reconnects through the restart and then the result', async () => {
  jest.useFakeTimers();
  answers(status());
  await show();
  // Declined: nothing is sent.
  (window.confirm as jest.Mock).mockReturnValueOnce(false);
  fireEvent.click(screen.getByRole('button', { name: '지금 업데이트' }));
  await act(async () => {});
  expect(apiPost).not.toHaveBeenCalled();

  (apiPost as jest.Mock).mockResolvedValue({ success: true, message: 'OK', data: status({ progress: run({ stage: 'requested', stages: [] }), apply: blocked('in_progress') }) });
  answers(
    status({ progress: run({ stage: 'backup' }), apply: blocked('in_progress') }),
    new Error('Failed to fetch'),
    new Error('Failed to fetch'),
    status({ current: { ...status().current, version: 'v1.0.1' }, last_run: run({ stage: 'done', running: false }), apply: blocked('up_to_date'),
      components: [{ ...status().components[0], installed: 'v1.0.1', status: 'current' }] }),
  );
  fireEvent.click(screen.getByRole('button', { name: '지금 업데이트' }));
  await act(async () => {});
  expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining('v1.0.1 버전으로 업데이트할까요?'));
  expect(apiPost).toHaveBeenCalledWith('/api/system/update/apply', { component: 'core', version: 'v1.0.1' });
  // The staged view opens over the page; put aside, the plain list underneath carries on.
  expect(screen.getByRole('dialog')).toHaveTextContent('나비맨 업데이트 설치');
  fireEvent.click(screen.getByRole('button', { name: '배경에서 계속' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByText(/v1\.0\.0 → v1\.0\.1 업데이트/)).toBeInTheDocument();
  expect(screen.getByText('요청: admin', { exact: false })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '지금 업데이트' })).toBeDisabled();

  await tick();
  const current = () => document.querySelector('.update-stage[aria-current="step"]');
  expect(current()).toHaveTextContent('데이터 백업');
  expect(screen.getByText('받기').closest('li')).toHaveClass('done');
  // The server goes away: not an error, a restart.
  await tick();
  expect(screen.getByText('서버가 다시 시작하고 있습니다. 다시 연결하는 중…')).toBeInTheDocument();
  expect(current()).toHaveTextContent('재시작');
  await tick();
  expect(screen.getByText('서버가 다시 시작하고 있습니다. 다시 연결하는 중…')).toBeInTheDocument();
  // It answers again, as the new version.
  await tick();
  expect(screen.queryByText(/다시 연결하는 중/)).not.toBeInTheDocument();
  expect(screen.getByText('v1.0.1 버전으로 업데이트했습니다.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '새로 고침' })).toBeInTheDocument();
  expect(screen.getByRole('row', { name: /코어/ })).toHaveTextContent('최신');
  // And it stops asking.
  const calls = (fetchWithRefresh as jest.Mock).mock.calls.length;
  await tick(); await tick();
  expect((fetchWithRefresh as jest.Mock).mock.calls.length).toBe(calls);
});

it('an update that rolled itself back says so, with the reason', async () => {
  jest.useFakeTimers();
  answers(status());
  await show();
  (apiPost as jest.Mock).mockResolvedValue({ success: true, message: 'OK', data: status({ progress: run({ stage: 'requested', stages: [] }) }) });
  answers(new Error('Failed to fetch'), status({ last_run: run({ stage: 'rolled_back', running: false, error: 'v1.0.1 did not come up healthy within 60s; rolled back to v1.0.0, which answers' }) }));
  fireEvent.click(screen.getByRole('button', { name: '지금 업데이트' }));
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: '배경에서 계속' }));
  await tick(); await tick();
  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent('새 버전이 정상으로 올라오지 않아 이전 버전(v1.0.0)으로 되돌렸습니다.');
  expect(alert).toHaveTextContent('did not come up healthy within 60s');
  expect(screen.queryByRole('button', { name: '새로 고침' })).not.toBeInTheDocument();
  fireEvent.click(within(alert).getByRole('button', { name: '닫기' }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('rolling back asks first and is refused with the server reason when it cannot start', async () => {
  answers(status());
  await show();
  (apiPost as jest.Mock).mockResolvedValue({ success: false, message: 'Cannot roll back: helper', data: { blockers: [{ code: 'helper_unreachable', detail: 'x' }] } });
  fireEvent.click(screen.getByRole('button', { name: /이전 버전으로 되돌리기/ }));
  await waitFor(() => expect(apiPost).toHaveBeenCalledWith('/api/system/update/rollback', {}));
  expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('v0.9.0 버전으로 되돌릴까요?'));
  expect(await screen.findByText('권한 도우미(nabiman-privileged-helper)가 실행 중이 아닙니다.')).toBeInTheDocument();
});

it('a run already in progress when the page opens is followed, and the history lists finished runs', async () => {
  (useApi as jest.Mock).mockReturnValue({ loading: false, error: null, refetch: jest.fn(), data: { entries: [
    { action: 'update', from: 'v0.9.0', to: 'v1.0.0', result: 'done', started_at: '2026-12-01T10:00:00Z', finished_at: '2026-12-01T10:01:00Z', error: null, actor: 'admin' },
    { action: 'rollback', from: 'v1.0.0', to: 'v0.9.0', result: 'failed', started_at: '2026-11-30T10:00:00Z', finished_at: null, error: 'v0.9.0 does not answer either', actor: null },
  ] } });
  answers(status({ progress: run({ action: 'rollback', stage: 'health', from: 'v1.0.0', to: 'v0.9.0', requested_by: null }), apply: blocked('in_progress'), rollback: blocked('in_progress') }));
  await show();
  expect(screen.getByText(/v1\.0\.0 → v0\.9\.0 되돌리기/)).toBeInTheDocument();
  expect(document.querySelector('.update-stage[aria-current="step"]')).toHaveTextContent('정상 확인');
  expect(document.querySelectorAll('.update-stage').length).toBe(3);
  expect(screen.getByRole('button', { name: '지금 확인' })).toBeDisabled();
  const rows = screen.getAllByRole('row').filter((r) => /v0\.9\.0/.test(r.textContent || '') && r.querySelector('td'));
  expect(rows[rows.length - 2]).toHaveTextContent('admin');
  expect(rows[rows.length - 1]).toHaveTextContent('서버에서 직접');
  expect(rows[rows.length - 1]).toHaveTextContent('v0.9.0 does not answer either');
});

it('lists the modules under the components as part of core, each with its state and no update of its own', async () => {
  answers(status({ modules: [
    { id: 'mec', name: 'module.mec', state: 'off', version: 'core' },
    { id: 'console', name: 'module.console', state: 'on', version: 'core' },
    { id: 'voice', name: 'module.voice', state: 'optional', version: 'core' },
  ] }));
  await show();
  const mec = screen.getByRole('row', { name: /MEC 관제/ });
  expect(within(mec).getByText('코어에 포함')).toBeInTheDocument();
  expect(within(mec).getByText('꺼짐')).toBeInTheDocument();
  expect(within(mec).queryByRole('button')).not.toBeInTheDocument();
  expect(within(screen.getByRole('row', { name: /VM 콘솔/ })).getByText('켜짐')).toBeInTheDocument();
  expect(within(screen.getByRole('row', { name: /받아쓰기·음성/ })).getByText('사용자 선택')).toBeInTheDocument();
  // The core row is still the one that updates.
  expect(screen.getAllByRole('button', { name: '지금 업데이트' })).toHaveLength(1);
});

it('an older server that lists no modules shows the components alone', async () => {
  answers(status());
  await show();
  expect(screen.queryByText('코어에 포함')).not.toBeInTheDocument();
});

const managedInstall = (): UpdateStatus['install'] => ({ ...status().install, mode: 'managed', reason: 'managed', run_mode: 'root',
  layout: { lib_dir: '/workspace/nabiman/releases', state_dir: '/workspace/nabiman/update-state', conf: '/workspace/nabiman/update.conf' } });

it('an install without systemd is updated like a packaged one, and names where it is', async () => {
  answers(status({ install: managedInstall() }));
  await show();
  expect(screen.getByText('패키지 설치(systemd 없이: 컨테이너·supervisor)')).toBeInTheDocument();
  expect(screen.getByText('/workspace/nabiman/releases')).toBeInTheDocument();
  expect(screen.getByText('/workspace/nabiman/update.conf')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '지금 업데이트' })).toBeEnabled();
  expect(screen.getByRole('button', { name: /이전 버전으로 되돌리기 \(v0\.9\.0\)/ })).toBeEnabled();
  expect(screen.queryByText(/개발 빌드/)).not.toBeInTheDocument();
  expect(screen.queryByText('여기에서는 설치할 수 없습니다')).not.toBeInTheDocument();
});

it('a missing updater in that layout is explained in its own words', async () => {
  answers(status({ install: managedInstall(), apply: blocked('no_updater'), rollback: blocked('no_updater') }));
  await show();
  expect(screen.getByRole('button', { name: '지금 업데이트' })).toBeDisabled();
  const note = screen.getByText('여기에서는 설치할 수 없습니다').closest('div') as HTMLElement;
  expect(note).toHaveTextContent('nabiman-managed-setup');
  expect(note).not.toHaveTextContent('systemd-run');
});

it('a development build says so, keeps the button for a newer release, and the question says what installing replaces', async () => {
  answers(status({ install: managedInstall(), current: { ...status().current, dev_build: true, dev_build_reason: 'directory', directory: 'dev-230dc32' } }));
  await show();
  const notice = screen.getByText('개발 빌드: 릴리스보다 앞선 빌드일 수 있습니다.').closest('p') as HTMLElement;
  expect(screen.getByText('dev-230dc32')).toBeInTheDocument();
  expect(screen.getByText(/실행 중인 폴더/)).toHaveTextContent('/workspace/nabiman/releases');
  expect(notice).toHaveTextContent('더 새로운 릴리스가 있습니다: v1.0.1. 설치하면 이 개발 빌드가 릴리스로 바뀝니다.');
  (apiPost as jest.Mock).mockResolvedValue({ success: false, message: 'no', data: null });
  fireEvent.click(screen.getByRole('button', { name: '지금 업데이트' }));
  await waitFor(() => expect(apiPost).toHaveBeenCalledWith('/api/system/update/apply', { component: 'core', version: 'v1.0.1' }));
  const question = (window.confirm as jest.Mock).mock.calls[0][0] as string;
  expect(question).toContain('v1.0.1 버전으로 업데이트할까요?');
  expect(question).toContain('지금 실행 중인 것은 개발 빌드입니다. 릴리스(v1.0.1)를 설치하면 개발 빌드가 릴리스로 바뀌고');
});

it('a development build that reports the newest release shows no update, no button and no new-version wording', async () => {
  answers(status({
    install: managedInstall(), current: { ...status().current, version: 'v1.0.1', dev_build: true, dev_build_reason: 'directory', directory: 'dev-230dc32' },
    latest: { ...status().latest!, newer: false }, apply: blocked('up_to_date'),
    components: [{ ...status().components[0], installed: 'v1.0.1', status: 'current' }],
    check: { ...status().check, last: { checked_at: '2026-12-04T09:10:00Z', ok: true, outcome: 'current', message: '' } },
  }));
  await show();
  expect(screen.getByText('개발 빌드: 릴리스보다 앞선 빌드일 수 있습니다.').closest('p')).toHaveTextContent('이 빌드가 알리는 버전(v1.0.1)은 최신 릴리스와 같아서 새 버전으로 알리지 않습니다.');
  expect(screen.queryByRole('button', { name: '지금 업데이트' })).not.toBeInTheDocument();
  expect(screen.queryByText(/새 버전이 있습니다/)).not.toBeInTheDocument();
  expect(screen.getByRole('row', { name: /코어/ })).toHaveTextContent('최신');
  // The release under it is still the way back.
  expect(screen.getByRole('button', { name: /이전 버전으로 되돌리기/ })).toBeEnabled();
});
