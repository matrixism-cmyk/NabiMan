import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from './i18n';
import App from './App';

jest.mock('./components/terminal/TerminalView', () => {
  const react = require('react');
  return { __esModule: true, default: react.forwardRef(function FakeTerminalView() {
    return react.createElement('div', { 'data-testid': 'fake-terminal' });
  }) };
});
// 시스템 opens on the log viewer, which scrolls (jsdom cannot); the menu is what is tested here.
jest.mock('./components/LogsPanel', () => ({ __esModule: true, default: () => null }));
const savedWindow = { id: 'tw_saved', title: 'local', subtitle: 'local', target: { kind: 'local' },
  x: 20, y: 20, w: 640, h: 400, z: 11, minimized: true, maximized: false };
let fetchMock: jest.SpyInstance;
beforeEach(() => {
  window.history.replaceState(null, '', '/');
  sessionStorage.clear(); localStorage.clear();
  localStorage.setItem('nabiman_lang', 'ko');
  localStorage.setItem('nabiman_term_windows', JSON.stringify([savedWindow]));
  fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    const data = url.endsWith('/api/users/me') ? {
      username: 'admin', role: 'admin', memberships: [], scope_restricted: false,
    } : url.endsWith('/provider') ? { enabled: false } : false;
    return { status: 200, ok: true, json: async () => ({ success: true, data }) } as Response;
  });
});
afterEach(() => { fetchMock.mockRestore(); });
const renderApp = () => render(<I18nProvider><App /></I18nProvider>);

test('logged-out page has signup and never restores saved terminals or requests terminal settings', async () => {
  renderApp();
  expect(screen.getByRole('button', { name: '회원가입 신청' })).toBeInTheDocument();
  expect(document.querySelector('.term-taskbar')).toBeNull();
  expect(screen.queryByTestId('fake-terminal')).not.toBeInTheDocument();
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/terminal'))).toBe(false);
});
test('logout unmounts restored terminals while retaining that owner’s layout for the next login', async () => {
  sessionStorage.setItem('nabiman_token', 'test-session');
  renderApp();
  await screen.findByTestId('fake-terminal');
  expect(document.querySelector('.term-taskbar')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^(Logout|로그아웃)$/ }));
  await screen.findByRole('button', { name: '회원가입 신청' });
  expect(document.querySelector('.term-taskbar')).toBeNull();
  expect(screen.queryByTestId('fake-terminal')).not.toBeInTheDocument();
  expect(sessionStorage.getItem('nabiman_token')).toBeNull();
  expect(JSON.parse(localStorage.getItem('nabiman_term_windows:admin')!)).toHaveLength(1);
});

test('direct signup URL displays the application form without terminal controls', () => {
  window.history.replaceState(null, '', '/signup');
  renderApp();
  expect(screen.getByRole('heading', { name: '회원가입 신청' })).toBeInTheDocument();
  expect(screen.getByLabelText('가입 아이디')).toBeInTheDocument();
  expect(document.querySelector('.term-taskbar')).toBeNull();
});

test('업데이트 (system update) is in the 시스템 menu and the header for a super administrator only', async () => {
  const updateCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/system/update')).length;
  const signInAs = (role: string, newer: boolean) => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      const data = url.endsWith('/api/users/me') ? { username: role, role, memberships: [], scope_restricted: false }
        : url.endsWith('/api/system/update') ? { latest: { version: 'v1.0.1', newer } }
          : url.endsWith('/provider') ? { enabled: false } : false;
      return { status: 200, ok: true, json: async () => ({ success: true, data }) } as Response;
    });
    sessionStorage.setItem('nabiman_token', 'test-session');
    return renderApp();
  };
  const systemTabs = async () => {
    fireEvent.click(await screen.findByRole('button', { name: '시스템' }));
    await screen.findByRole('button', { name: '로그' });
    return Array.from(document.querySelectorAll('.sidebar-btn')).map((b) => b.textContent);
  };
  for (const role of ['operator', 'viewer']) {
    const { unmount } = signInAs(role, true);
    expect(await systemTabs()).not.toContain('업데이트');
    expect(document.querySelector('.update-badge')).toBeNull();
    expect(updateCalls()).toBe(0);
    unmount();
    sessionStorage.clear();
  }
  signInAs('admin', true);
  expect(await systemTabs()).toContain('업데이트');
  fireEvent.click(await screen.findByRole('button', { name: '새 버전 v1.0.1' }));
  await waitFor(() => expect(window.location.hash).toBe('#system/systemUpdate'));
  expect(updateCalls()).toBeGreaterThan(0);
}, 30_000); // three sign-ins, each rendering the whole shell
