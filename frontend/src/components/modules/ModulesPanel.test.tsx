import React, { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '../../i18n';
import { apiRequest } from '../../shared/api/useApi';
import { ModuleRow } from '../../shared/modules';
import { moduleRow, moduleRows, StaticModules } from '../../shared/modules/moduleFixtures';
import { confirmDialog } from '../../shared/ui/ConfirmDialog';
import ModuleNoticeBar from './ModuleNoticeBar';
import ModulesPanel from './ModulesPanel';
import { ERROR_CODES, REASON_CODES, reasonSentence } from './moduleWords';
import translations from '../../i18n/translations/modules';

jest.mock('../../shared/api/useApi', () => ({ apiRequest: jest.fn() }));
jest.mock('../../shared/ui/ConfirmDialog', () => ({ confirmDialog: jest.fn() }));
const request = apiRequest as jest.Mock;
const confirm = confirmDialog as jest.Mock;

/** The page with a list that follows what the server answers, like the provider. */
function Page({ start, refresh }: { start: ModuleRow[]; refresh?: () => Promise<void> }) {
  const [rows, setRows] = useState(start);
  return <I18nProvider><StaticModules rows={rows} accept={setRows} refresh={refresh}><ModulesPanel /></StaticModules></I18nProvider>;
}
const card = (name: string) => screen.getByRole('heading', { name }).closest('li') as HTMLElement;
const choice = (name: string, label: string) => within(within(card(name)).getByRole('radiogroup')).getByRole('radio', { name: label });
const answer = (rows: ModuleRow[]) => ({ success: true, message: 'OK', data: { modules: rows } });
const refusal = (code: string, module: string) => ({ success: false, message: `The ${module} module refused`, data: { code, module } });

beforeEach(() => {
  localStorage.clear(); localStorage.setItem('nabiman_lang', 'ko');
  request.mockReset(); confirm.mockReset();
  confirm.mockResolvedValue(true);
});

it('lists every module with its name, what it is and what it includes', () => {
  const rows = moduleRows({ mec: 'off', rack: 'off' }).map((row) => (row.id === 'console'
    ? { ...row, includes: { tabs: [], addons: ['guacd'], settings: ['guacd_addr'] } } : row));
  render(<Page start={rows} />);
  expect(screen.getAllByRole('listitem').filter((li) => li.classList.contains('mod-row'))).toHaveLength(11);
  const vm = within(card('VM 콘솔'));
  expect(vm.getByText('가상머신 화면을 브라우저에서 엽니다(VNC·RDP).')).toBeInTheDocument();
  expect(vm.getByText('원격 화면의 VM 콘솔 목록, 시작 메뉴의 콘솔, 콘솔 창')).toBeInTheDocument();
  expect(vm.getByText('guacd')).toBeInTheDocument();
  expect(vm.getByText('guacd_addr')).toBeInTheDocument();
  expect(vm.getByText('동작 중')).toBeInTheDocument();
  // Menus by the names the menu shows; a module that is a whole menu is named by it.
  expect(within(card('받아쓰기·음성')).getByText('Claude 메뉴 전체')).toBeInTheDocument();
  expect(within(card('알림 규칙')).getByText('알림 규칙', { selector: 'dd' })).toBeInTheDocument();
  expect(within(card('MEC 관제')).getByText(/통합관제, MEC 대시보드.* 외 9개/)).toBeInTheDocument();
  expect(choice('MEC 관제', '꺼짐')).toHaveAttribute('aria-checked', 'true');
  expect(choice('VM 콘솔', '켜짐')).toHaveAttribute('aria-checked', 'true');
});

it('looks at the status again when the page opens', () => {
  const refresh = jest.fn(async () => {});
  render(<Page start={moduleRows()} refresh={refresh} />);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('turns a module on at once, and the list follows the answer', async () => {
  request.mockResolvedValue(answer(moduleRows({ rack: 'off' })));
  render(<Page start={moduleRows({ mec: 'off', rack: 'off' })} />);
  fireEvent.click(choice('MEC 관제', '켜짐'));
  await waitFor(() => expect(choice('MEC 관제', '켜짐')).toHaveAttribute('aria-checked', 'true'));
  expect(request).toHaveBeenCalledWith('/api/modules/mec', { method: 'PUT', body: JSON.stringify({ state: 'on', default_on: true }) });
  expect(confirm).not.toHaveBeenCalled();
});

it('asks before turning a module off, saying what goes and that work in progress is not interrupted', async () => {
  request.mockResolvedValue(answer(moduleRows({ console: 'off' })));
  render(<Page start={moduleRows()} />);
  fireEvent.click(choice('VM 콘솔', '꺼짐'));
  await waitFor(() => expect(request).toHaveBeenCalled());
  const asked = confirm.mock.calls[0][0];
  expect(asked.title).toBe('VM 콘솔 끄기');
  expect(asked.message).toContain('이미 진행 중인 작업(열려 있는 연결, 녹화 중인 세션)은 끊지 않습니다');
  expect(asked.items).toEqual(['원격 화면의 VM 콘솔 목록, 시작 메뉴의 콘솔, 콘솔 창']);
  expect(asked.danger).toBe(true);
  expect(request).toHaveBeenCalledWith('/api/modules/console', { method: 'PUT', body: JSON.stringify({ state: 'off', default_on: true }) });
  await waitFor(() => expect(choice('VM 콘솔', '꺼짐')).toHaveAttribute('aria-checked', 'true'));
});

it('names the menus that go when the module has some', async () => {
  request.mockResolvedValue(answer(moduleRows({ voice: 'off' })));
  render(<Page start={moduleRows()} />);
  fireEvent.click(choice('받아쓰기·음성', '꺼짐'));
  await waitFor(() => expect(confirm).toHaveBeenCalled());
  expect(confirm.mock.calls[0][0].items).toEqual(['Claude 메뉴 전체', '터미널과 콘솔의 받아쓰기 버튼, 받아쓰기 설정']);
});

it('leaves the module as it was when the question is declined', async () => {
  confirm.mockResolvedValue(false);
  render(<Page start={moduleRows()} />);
  fireEvent.click(choice('VM 콘솔', '꺼짐'));
  await waitFor(() => expect(confirm).toHaveBeenCalled());
  expect(request).not.toHaveBeenCalled();
  expect(choice('VM 콘솔', '켜짐')).toHaveAttribute('aria-checked', 'true');
});

describe('each user’s choice', () => {
  it('cannot be picked for a module that is on or off only, and says why', () => {
    render(<Page start={moduleRows()} />);
    for (const name of ['세션 녹화', '공개 API', '서버 관리']) {
      expect(choice(name, '사용자 선택')).toBeDisabled();
      expect(choice(name, '사용자 선택')).toHaveAttribute('title', '이 모듈은 켜짐과 꺼짐만 고를 수 있습니다.');
      expect(within(card(name)).getByText('이 모듈은 켜짐과 꺼짐만 고를 수 있습니다.')).toBeInTheDocument();
      expect(choice(name, '꺼짐')).toBeEnabled();
    }
    expect(choice('VM 콘솔', '사용자 선택')).toBeEnabled();
  });

  it('shows what a user starts with, and saves a change of it at once', async () => {
    const before = moduleRows({ voice: 'optional' });
    const after = before.map((row) => (row.id === 'voice' ? { ...row, default_on: false, visible: false } : row));
    request.mockResolvedValue(answer(after));
    render(<Page start={before} />);
    expect(within(card('VM 콘솔')).queryByRole('switch')).not.toBeInTheDocument();
    const start = within(card('받아쓰기·음성')).getByRole('switch', { name: '처음 상태' });
    expect(start).toBeChecked();
    expect(within(card('받아쓰기·음성')).getByText('처음 상태: 보임')).toBeInTheDocument();
    fireEvent.click(start);
    await waitFor(() => expect(within(card('받아쓰기·음성')).getByText('처음 상태: 숨김')).toBeInTheDocument());
    expect(request).toHaveBeenCalledWith('/api/modules/voice', { method: 'PUT', body: JSON.stringify({ state: 'optional', default_on: false }) });
    expect(confirm).not.toHaveBeenCalled();
  });

  it('does not ask when a module goes from on to each user’s choice', async () => {
    request.mockResolvedValue(answer(moduleRows({ voice: 'optional' })));
    render(<Page start={moduleRows()} />);
    fireEvent.click(choice('받아쓰기·음성', '사용자 선택'));
    await waitFor(() => expect(choice('받아쓰기·음성', '사용자 선택')).toHaveAttribute('aria-checked', 'true'));
    expect(confirm).not.toHaveBeenCalled();
  });
});

it('shows a module locked in the settings file, with its switch disabled', () => {
  const rows = moduleRows().map((row) => (row.id === 'rack'
    ? moduleRow('rack', 'off', { locked: true, reasons: [{ code: 'locked', detail: 'modules_off' }] }) : row));
  render(<Page start={rows} />);
  const rack = within(card('서버실 랙'));
  expect(rack.getByText('설정 파일에서 잠김')).toBeInTheDocument();
  expect(rack.getByText('설정 파일(modules_off)에서 꺼 두어 여기에서는 켤 수 없습니다.')).toBeInTheDocument();
  for (const radio of rack.getAllByRole('radio')) expect(radio).toBeDisabled();
});

it('shows a module that takes effect after a restart', () => {
  const rows = moduleRows().map((row) => (row.id === 'mec'
    ? moduleRow('mec', 'on', { restart_required: true, status: 'needs_setup', reasons: [{ code: 'restart_required', detail: 'MEC was off when NabiMan started' }] }) : row));
  render(<Page start={rows} />);
  const mec = within(card('MEC 관제'));
  expect(mec.getByText('재시작 뒤 적용')).toBeInTheDocument();
  expect(mec.getByText('설정 필요')).toBeInTheDocument();
  expect(mec.getByText(/나비맨이 시작할 때 MEC가 꺼져 있었습니다/)).toBeInTheDocument();
});

it.each([
  ['MODULE_OPTIONAL_NOT_ALLOWED', '이 모듈은 켜짐과 꺼짐만 고를 수 있습니다.'],
  ['MODULE_NOT_IN_PLAN', '지금 라이선스에 이 모듈이 들어 있지 않아 켤 수 없습니다.'],
  ['MODULE_LOCKED', '설정 파일에서 잠가 두어 켤 수 없습니다.'],
])('says why a change was refused (%s)', async (code, sentence) => {
  request.mockResolvedValue(refusal(code, 'mec'));
  render(<Page start={moduleRows({ mec: 'off' })} />);
  fireEvent.click(choice('MEC 관제', '켜짐'));
  expect(await within(card('MEC 관제')).findByRole('alert')).toHaveTextContent(sentence);
  expect(choice('MEC 관제', '꺼짐')).toHaveAttribute('aria-checked', 'true');
});

it('says what the server said for a refusal it has no sentence for, and when the server cannot be reached', async () => {
  request.mockResolvedValueOnce({ success: false, message: 'Cannot save the module settings: disk full', data: null });
  render(<Page start={moduleRows({ mec: 'off' })} />);
  fireEvent.click(choice('MEC 관제', '켜짐'));
  expect(await within(card('MEC 관제')).findByRole('alert')).toHaveTextContent('바꾸지 못했습니다: Cannot save the module settings: disk full');
  request.mockRejectedValueOnce(new Error('Failed to fetch'));
  fireEvent.click(choice('MEC 관제', '켜짐'));
  await waitFor(() => expect(within(card('MEC 관제')).getByRole('alert')).toHaveTextContent('바꾸지 못했습니다: Failed to fetch'));
});

describe('reasons', () => {
  const t = (key: string, vars: Record<string, string | number> = {}) =>
    Object.entries(vars).reduce((text, [k, v]) => text.replace(`{${k}}`, String(v)), translations[key]?.ko ?? key);

  it('every code the server can give has a sentence in every language', () => {
    for (const code of REASON_CODES) {
      for (const lang of ['ko', 'en', 'ja'] as const) expect(translations[`modules.reason.${code}`]?.[lang]).toBeTruthy();
    }
    for (const code of ERROR_CODES) expect(translations[`modules.error.${code}`]?.ko).toBeTruthy();
  });

  it('are the codes of backend/src/modules/status.rs', () => {
    const fs = require('fs'); const path = require('path');
    const source: string = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'backend', 'src', 'modules', 'status.rs'), 'utf8');
    const emitted = new Set([
      ...Array.from(source.matchAll(/add\(\s*(?:Level::\w+|if [^,]+\{[^}]+\} else \{[^}]+\}),\s*"([a-z_]+)"/g)).map((m) => m[1]),
      ...Array.from(source.matchAll(/Reason \{ code: "([a-z_]+)"/g)).map((m) => m[1]),
    ]);
    expect(Array.from(emitted).sort()).toEqual([...REASON_CODES].sort());
  });

  it('are put in plain words with their detail', () => {
    expect(reasonSentence({ code: 'addon_missing', detail: 'guacd' }, t)).toBe('필요한 부가 프로그램이 이 서버에 없습니다: guacd');
    expect(reasonSentence({ code: 'dictation_not_configured', detail: 'dictation_url' }, t)).toBe('받아쓰기 서버 주소가 설정되지 않았습니다(dictation_url).');
  });

  it('a code this version does not know is shown as it came', () => {
    expect(reasonSentence({ code: 'quota_exceeded', detail: '3 of 3' }, t)).toBe('quota_exceeded: 3 of 3');
    expect(reasonSentence({ code: 'quota_exceeded', detail: '' }, t)).toBe('quota_exceeded');
  });

  it('are listed on the module they belong to', () => {
    const rows = moduleRows().map((row) => (row.id === 'voice' ? moduleRow('voice', 'on', {
      status: 'addon_missing', reasons: [{ code: 'addon_missing', detail: 'claude' }, { code: 'dictation_not_configured', detail: 'dictation_url' }],
    }) : row));
    render(<Page start={rows} />);
    const voice = within(card('받아쓰기·음성'));
    expect(voice.getByText('부가 프로그램 없음')).toBeInTheDocument();
    expect(voice.getByText('필요한 부가 프로그램이 이 서버에 없습니다: claude')).toBeInTheDocument();
    expect(voice.getByText('받아쓰기 서버 주소가 설정되지 않았습니다(dictation_url).')).toBeInTheDocument();
  });
});

describe('the notice over a page', () => {
  const bar = (notice: React.ComponentProps<typeof ModuleNoticeBar>['notice'], rows = moduleRows(), onDismiss = jest.fn()) => {
    render(<I18nProvider><StaticModules rows={rows}><ModuleNoticeBar notice={notice} onDismiss={onDismiss} /></StaticModules></I18nProvider>);
    return onDismiss;
  };

  it('is not there without something to say', () => {
    bar(null);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('says a hidden module is shown only now, with the way to 내 화면', () => {
    const opened = jest.fn();
    window.addEventListener('nabiman_open_my_view', opened);
    bar({ kind: 'hidden', module: 'mec' }, moduleRows({ mec: 'optional' }, { mec: false }));
    expect(screen.getByRole('status')).toHaveTextContent('숨긴 모듈입니다. ‘MEC 관제’ 모듈을 주소로 직접 열어서 지금만 보여 드립니다.');
    fireEvent.click(screen.getByRole('button', { name: '내 화면 열기' }));
    expect(opened).toHaveBeenCalledTimes(1);
    window.removeEventListener('nabiman_open_my_view', opened);
  });

  it('says a module is off, also to an account that is not told of it, and can be put away', () => {
    const dismiss = bar({ kind: 'off', module: 'public-api' }, []);
    expect(screen.getByRole('status')).toHaveTextContent('‘공개 API’ 모듈이 이 서버에서 꺼져 있어 첫 화면으로 옮겼습니다.');
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect(dismiss).toHaveBeenCalledTimes(1);
  });
});
