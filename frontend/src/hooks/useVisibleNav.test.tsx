import React, { useState } from 'react';
import { act, render, screen } from '@testing-library/react';
import { Category, Tab } from '../nav';
import { ModuleId, ModuleRow, ModuleState } from '../shared/modules';
import { asMember, moduleRows, StaticModules } from '../shared/modules/moduleFixtures';
import { useVisibleNav } from './useVisibleNav';

const mockAsked: string[] = [];
let mockRack = true;
jest.mock('../shared/api/useApi', () => ({
  useApi: (endpoint: string) => { if (endpoint) mockAsked.push(endpoint); return { data: endpoint ? true : null }; },
}));
jest.mock('../shared/branding/branding', () => ({ useBranding: () => ({ product_name: 'NabiMan', rack: mockRack }) }));

interface Shown { cats: string[]; labels: Record<string, string>; tabs: Record<string, string[]>; hidden: Set<Tab>; at: string; notice: string }
let shown: Shown;
let arriveAt: (cat: Category, tab: Tab) => void;
let goTo: (cat: Category, tab: Tab) => void;

function Shell({ role = 'admin', scoped = false, start }: { role?: string; scoped?: boolean; start?: [Category, Tab] }) {
  const [at, setAt] = useState<[Category, Tab]>(start || ['dashboard', 'server']);
  const [go] = useState(() => (cat: Category, tab: Tab) => setAt([cat, tab]));
  const nav = useVisibleNav({ ready: true, role, scoped, full: !scoped, activeCat: at[0], activeTab: at[1], go });
  shown = {
    cats: nav.visibleCategories.map((c) => c.key),
    labels: Object.fromEntries(nav.visibleCategories.map((c) => [c.key, c.labelKey])),
    tabs: Object.fromEntries(nav.visibleCategories.map((c) => [c.key, c.tabs.map((t) => t.key)])),
    hidden: nav.hiddenTabs,
    at: at.join('/'),
    notice: nav.notice ? `${nav.notice.kind}:${nav.notice.module}` : '',
  };
  arriveAt = (cat, tab) => { setAt([cat, tab]); nav.arrive(tab); };
  goTo = go;
  return <button onClick={nav.dismissNotice}>dismiss</button>;
}

const mount = (rows: ModuleRow[] | null, props: React.ComponentProps<typeof Shell> = {}) =>
  render(rows ? <StaticModules rows={rows}><Shell {...props} /></StaticModules> : <Shell {...props} />);

beforeEach(() => { mockAsked.length = 0; mockRack = true; });

it('shows today’s menu when every module is on', () => {
  mount(moduleRows());
  expect(shown.cats).toEqual(['administration', 'dashboard', 'monitoring', 'management', 'security', 'system', 'remote', 'mec', 'claude']);
  expect(shown.labels.mec).toBe('cat.mec');
  expect(shown.tabs.mec).toContain('mecRack');
  expect(shown.tabs.administration).toEqual(['usermgmt', 'scopeSettings', 'loginSessions', 'mfa', 'appSettings', 'modules']);
});

it('is the same without a provider (a component on its own)', () => {
  mount(null);
  expect(shown.cats).toContain('mec');
  expect(shown.cats).toContain('claude');
});

// off / on / optional × the account's own choice: is the module's menu there?
it.each<[ModuleState, boolean | undefined, boolean, boolean]>([
  ['off', undefined, true, false],
  ['on', undefined, true, true],
  ['optional', undefined, true, true],
  ['optional', undefined, false, false],
  ['optional', true, false, true],
  ['optional', false, true, false],
])('MEC %s, my choice %s, default %s → menu shown: %s', (state, mine, defaultOn, visible) => {
  const rows = moduleRows({ mec: state, rack: 'off' }, mine === undefined ? {} : { mec: mine })
    .map((row) => (row.id === 'mec' && state === 'optional' ? { ...row, default_on: defaultOn, visible: mine ?? defaultOn } : row));
  mount(rows);
  expect(shown.cats.includes('mec')).toBe(visible);
  expect(shown.hidden.has('mecNoc')).toBe(!visible);
});

it('hides the same tabs from an ordinary account, which is not told of modules that are off', () => {
  mount(asMember(moduleRows({ mec: 'off', rack: 'off', voice: 'off', alerts: 'off' })), { role: 'viewer' });
  expect(shown.cats).not.toContain('mec');
  expect(shown.cats).not.toContain('claude');
  expect(shown.hidden.has('alertrules')).toBe(true);
  expect(shown.hidden.has('mecTenants')).toBe(true);
});

it('drops a menu whose tabs are all hidden, and keeps one that has a tab left', () => {
  mount(moduleRows({ voice: 'off', host: 'off' }));
  expect(shown.cats).not.toContain('claude');
  // 모니터링 keeps 진단 (core); 관리 keeps 백업·알림 채널·알림 규칙; 보안 keeps 감사·엔터프라이즈 인증.
  expect(shown.tabs.monitoring).toEqual(['diagnostics']);
  expect(shown.tabs.management).toEqual(['backup', 'notifications', 'alertrules']);
  expect(shown.tabs.security).toEqual(['audit', 'enterpriseauth']);
  expect(shown.tabs.system).toEqual(['license', 'systemUpdate']);
});

it('does not ask what the server has installed while the host module is off', () => {
  mount(moduleRows({ host: 'off' }));
  expect(mockAsked).toEqual([]);
});

it('asks what the server has installed while the host module is on', () => {
  mount(moduleRows());
  expect(new Set(mockAsked)).toEqual(new Set(['/api/containers/available', '/api/database/available', '/api/mail/available', '/api/dns/available']));
});

describe('the rack without MEC', () => {
  it('keeps its place and gives the menu the rack’s name', () => {
    mount(moduleRows({ mec: 'off' }));
    expect(shown.tabs.mec).toEqual(['mecRack']);
    expect(shown.labels.mec).toBe('tab.mecRack');
  });

  it('is the same when MEC is hidden by the account’s own choice', () => {
    mount(moduleRows({ mec: 'optional' }, { mec: false }));
    expect(shown.tabs.mec).toEqual(['mecRack']);
    expect(shown.labels.mec).toBe('tab.mecRack');
  });

  it('MEC without the rack is plain MEC', () => {
    mount(moduleRows({ rack: 'off' }));
    expect(shown.labels.mec).toBe('cat.mec');
    expect(shown.tabs.mec).not.toContain('mecRack');
  });

  it('a rack that is on but not set up stays out, as before', () => {
    mockRack = false;
    mount(moduleRows({ mec: 'off' }));
    expect(shown.cats).not.toContain('mec');
  });
});

describe('the 모듈 tab', () => {
  it.each(['operator', 'viewer'])('is not there for a %s', (role) => {
    mount(asMember(moduleRows()), { role });
    expect(shown.hidden.has('modules')).toBe(true);
    expect(Object.values(shown.tabs).flat()).not.toContain('modules');
  });

  it('is not there for a scoped administrator, whose tenant tab follows the MEC module', () => {
    mount(asMember(moduleRows()), { role: 'operator', scoped: true, start: ['administration', 'usermgmt'] });
    expect(Object.values(shown.tabs).flat().sort()).toEqual(['loginSessions', 'mecTenants', 'mfa', 'remote', 'scopeSettings', 'usermgmt']);
    expect(shown.labels.administration).toBe('cat.scopeAdministration');
  });

  it('a scoped administrator loses the tenant tab with MEC off', () => {
    mount(asMember(moduleRows({ mec: 'off' })), { role: 'operator', scoped: true, start: ['administration', 'usermgmt'] });
    expect(Object.values(shown.tabs).flat()).not.toContain('mecTenants');
  });
});

describe('an address that leads into a module', () => {
  it('hidden by the account itself: opened all the same, with a notice, until the account leaves', () => {
    mount(moduleRows({ mec: 'optional' }, { mec: false }));
    expect(shown.cats).toContain('mec'); // the rack
    expect(shown.hidden.has('mecNoc')).toBe(true);
    act(() => arriveAt('mec', 'mecNoc'));
    expect(shown.at).toBe('mec/mecNoc');
    expect(shown.notice).toBe('hidden:mec');
    expect(shown.tabs.mec).toContain('mecTenants');
    // Moving inside the module keeps it open.
    act(() => goTo('mec', 'mecTenants'));
    expect(shown.at).toBe('mec/mecTenants');
    expect(shown.notice).toBe('hidden:mec');
    // Leaving puts it away again.
    act(() => goTo('dashboard', 'server'));
    expect(shown.notice).toBe('');
    expect(shown.hidden.has('mecNoc')).toBe(true);
  });

  it('hidden by its default (no choice made) is the same', () => {
    const rows = moduleRows({ voice: 'optional' }).map((row) => (row.id === 'voice' ? { ...row, default_on: false, visible: false } : row));
    mount(rows);
    expect(shown.cats).not.toContain('claude');
    act(() => arriveAt('claude', 'claudeChat'));
    expect(shown.at).toBe('claude/claudeChat');
    expect(shown.notice).toBe('hidden:voice');
  });

  it('switched off: the first screen instead, with a notice that is said once', () => {
    mount(moduleRows({ mec: 'off', rack: 'off' }), { start: ['mec', 'mecNoc'] });
    expect(shown.at).toBe('dashboard/server');
    expect(shown.notice).toBe('off:mec');
    act(() => screen.getByText('dismiss').click());
    expect(shown.notice).toBe('');
    act(() => goTo('system', 'license'));
    expect(shown.notice).toBe('');
  });

  it('switched off, for an ordinary account that is not told which modules exist', () => {
    mount(asMember(moduleRows({ mec: 'off', rack: 'off' })), { role: 'viewer', start: ['mec', 'mecNoc'] });
    expect(shown.at).toBe('dashboard/server');
    expect(shown.notice).toBe('off:mec');
  });

  it('a tab the role may not open still goes to the first tab there is, without a module notice', () => {
    mount(asMember(moduleRows()), { role: 'viewer', start: ['administration', 'appSettings'] });
    expect(shown.notice).toBe('');
    expect(shown.at).not.toBe('administration/appSettings');
  });
});

it('a page open when its module is switched off moves to the first screen, with the notice', () => {
  const view = mount(moduleRows(), { start: ['mec', 'mecNoc'] });
  expect(shown.at).toBe('mec/mecNoc');
  expect(shown.notice).toBe('');
  // The list was read again (a call was answered MODULE_DISABLED): MEC is off now.
  view.rerender(<StaticModules rows={moduleRows({ mec: 'off', rack: 'off' })}><Shell start={['mec', 'mecNoc']} /></StaticModules>);
  expect(shown.at).toBe('dashboard/server');
  expect(shown.notice).toBe('off:mec');
});

it('hiding a module in 내 화면 while on its page moves on without a notice', () => {
  const view = mount(moduleRows({ voice: 'optional' }), { start: ['claude', 'claudeChat'] });
  expect(shown.at).toBe('claude/claudeChat');
  view.rerender(<StaticModules rows={moduleRows({ voice: 'optional' }, { voice: false })}><Shell start={['claude', 'claudeChat']} /></StaticModules>);
  expect(shown.at).toBe('dashboard/server');
  expect(shown.notice).toBe('');
});

it('every module has its tabs hidden when off, and only those', () => {
  const ids: ModuleId[] = ['mec', 'rack', 'voice', 'alerts', 'host'];
  for (const id of ids) {
    const { unmount } = mount(moduleRows({ [id]: 'off' }));
    const all = moduleRows();
    const own = all.find((row) => row.id === id)!.includes.tabs;
    for (const tab of own) expect(shown.hidden.has(tab as Tab)).toBe(true);
    for (const row of all.filter((r) => r.id !== id)) for (const tab of row.includes.tabs) expect(shown.hidden.has(tab as Tab)).toBe(false);
    unmount();
  }
});
