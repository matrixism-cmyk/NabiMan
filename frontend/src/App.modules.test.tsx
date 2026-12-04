import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from './i18n';
import App from './App';
import { forgetBranding } from './shared/branding/branding';
import { fetchWithRefresh } from './shared/api/useApi';
import { ModuleRow } from './shared/modules';
import { asMember, moduleRows } from './shared/modules/moduleFixtures';

// The shell with modules: the menu, the 모듈 tab, 내 화면, and where an address leads.
jest.mock('./components/terminal/TerminalView', () => {
  const react = require('react');
  return { __esModule: true, default: react.forwardRef(() => react.createElement('div', { 'data-testid': 'fake-terminal' })) };
});
jest.mock('./components/ServerStatusPanel', () => ({ __esModule: true, default: () => <div data-testid="status-page" /> }));
jest.mock('./components/mec/MecNocPanel', () => ({ __esModule: true, default: () => <div data-testid="noc-page" /> }));
jest.mock('./components/claude/ClaudeChatPanel', () => ({ __esModule: true, default: () => <div data-testid="chat-page" /> }));
jest.mock('./components/modules/ModulesPanel', () => ({ __esModule: true, default: () => <div data-testid="modules-page" /> }));
jest.mock('./components/rack/RackPanel', () => ({ __esModule: true, default: () => <div data-testid="rack-page" /> }));

let role = 'admin';
let rows: ModuleRow[] = moduleRows();
let rack = false;
let fetchMock: jest.SpyInstance;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  role = 'admin'; rows = moduleRows(); rack = false;
  forgetBranding();
  window.history.replaceState(null, '', '/');
  sessionStorage.clear(); localStorage.clear();
  localStorage.setItem('nabiman_lang', 'ko');
  localStorage.setItem('nabiman_first_run:kim', JSON.stringify({ dismissed: true, done: [] }));
  sessionStorage.setItem('nabiman_token', 'test-session');
  fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/api/modules')) return json(200, { success: true, message: 'OK', data: { modules: role === 'admin' ? rows : asMember(rows) } });
    if (url.includes('/api/rack/')) return json(404, { success: false, message: 'off', data: { code: 'MODULE_DISABLED', module: 'rack' } });
    const data = url.endsWith('/api/users/me') ? { id: 'u1', username: 'kim', role, memberships: [], scope_restricted: false }
      : url.endsWith('/api/branding') ? { product_name: 'NabiMan', feedback_widget: null, noc_contact: null, rack }
      : url.endsWith('/provider') ? { enabled: false } : false;
    return json(200, { success: true, message: 'OK', data });
  });
});
afterEach(() => { fetchMock.mockRestore(); });

const start = async (hash = '') => {
  if (hash) window.history.replaceState(null, '', `/${hash}`);
  render(<I18nProvider><App /></I18nProvider>);
  await screen.findByRole('navigation');
};
const menus = () => within(document.querySelector('.cat-nav') as HTMLElement).getAllByRole('button').map((b) => b.textContent);
const sidebar = () => Array.from(document.querySelectorAll('.sidebar-btn')).map((b) => b.textContent);

it('a super administrator has the 모듈 tab, after the settings', async () => {
  await start('#administration/modules');
  expect(await screen.findByTestId('modules-page')).toBeInTheDocument();
  expect(sidebar().slice(-2)).toEqual(['환경설정', '모듈']);
});

it.each(['operator', 'viewer'])('a %s has no 모듈 tab, and its address leads nowhere', async (who) => {
  role = who;
  await start('#administration/modules');
  await waitFor(() => expect(window.location.hash).not.toBe('#administration/modules'));
  expect(screen.queryByTestId('modules-page')).not.toBeInTheDocument();
  expect(sidebar()).not.toContain('모듈');
  expect(screen.queryByText('모듈', { selector: 'button' })).not.toBeInTheDocument();
});

it('the menu of a module that is off is not there (not a menu of error pages)', async () => {
  rows = moduleRows({ mec: 'off', rack: 'off', voice: 'off' });
  await start();
  await screen.findByTestId('status-page');
  expect(menus()).toEqual(['최고관리자', '대시보드', '모니터링', '관리', '보안', '시스템', '원격']);
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/mec/'))).toBe(false);
});

it('with every module on the menus are today’s', async () => {
  rack = true;
  await start();
  await screen.findByTestId('status-page');
  await waitFor(() => expect(menus()).toEqual(['최고관리자', '대시보드', '모니터링', '관리', '보안', '시스템', '원격', 'MEC', 'Claude']));
});

it('the rack without MEC keeps its address and gives the menu its own name', async () => {
  rack = true;
  rows = moduleRows({ mec: 'off' });
  await start('#mec/mecRack');
  expect(await screen.findByTestId('rack-page')).toBeInTheDocument();
  expect(menus()).toContain('서버실 랙');
  expect(menus()).not.toContain('MEC');
  expect(window.location.hash).toBe('#mec/mecRack');
});

describe('내 화면', () => {
  it('is not in the header while nothing is left to each user', async () => {
    await start();
    expect(screen.queryByRole('button', { name: '내 화면' })).not.toBeInTheDocument();
  });

  it('is there for anyone once a module is', async () => {
    role = 'viewer';
    rows = moduleRows({ console: 'optional' });
    await start();
    fireEvent.click(await screen.findByRole('button', { name: '내 화면' }));
    expect(within(screen.getByRole('dialog', { name: '내 화면' })).getByRole('switch', { name: 'VM 콘솔 보이기' })).toBeChecked();
  });
});

describe('an address into a module', () => {
  it('that is off: the first screen, with a notice said once', async () => {
    rows = moduleRows({ mec: 'off', rack: 'off' });
    await start('#mec/mecNoc');
    expect(await screen.findByTestId('status-page')).toBeInTheDocument();
    expect(screen.queryByTestId('noc-page')).not.toBeInTheDocument();
    const notice = document.querySelector('.module-notice') as HTMLElement;
    expect(notice).toHaveTextContent('‘MEC 관제’ 모듈이 이 서버에서 꺼져 있어 첫 화면으로 옮겼습니다.');
    expect(window.location.hash).toBe('#dashboard/server');
    fireEvent.click(within(notice).getByRole('button', { name: '닫기' }));
    expect(document.querySelector('.module-notice')).toBeNull();
  });

  it('that the account hid: opened, with a slim notice and the way to 내 화면', async () => {
    rows = moduleRows({ voice: 'optional' }, { voice: false });
    await start('#claude/claudeChat');
    expect(await screen.findByTestId('chat-page')).toBeInTheDocument();
    expect(menus()).toContain('Claude');
    const notice = document.querySelector('.module-notice') as HTMLElement;
    expect(notice).toHaveTextContent('숨긴 모듈입니다. ‘받아쓰기·음성’ 모듈을 주소로 직접 열어서 지금만 보여 드립니다.');
    fireEvent.click(within(notice).getByRole('button', { name: '내 화면 열기' }));
    expect(screen.getByRole('dialog', { name: '내 화면' })).toBeInTheDocument();
  });

  it('the account hid, without its address: not in the menu', async () => {
    rows = moduleRows({ voice: 'optional' }, { voice: false });
    await start();
    await screen.findByTestId('status-page');
    expect(menus()).not.toContain('Claude');
    expect(document.querySelector('.module-notice')).toBeNull();
  });
});

it('a page open when its module is switched off moves on at the next refused call, with the notice', async () => {
  rack = true;
  await start('#mec/mecRack');
  expect(await screen.findByTestId('rack-page')).toBeInTheDocument();
  // The administrator turns the rack off; the page's next call is refused.
  rows = moduleRows({ rack: 'off' });
  await fetchWithRefresh('/api/rack/status');
  expect(await screen.findByTestId('status-page')).toBeInTheDocument();
  expect(document.querySelector('.module-notice')).toHaveTextContent('‘서버실 랙’ 모듈이 이 서버에서 꺼져 있어 첫 화면으로 옮겼습니다.');
  expect(menus()).toContain('MEC');
});
