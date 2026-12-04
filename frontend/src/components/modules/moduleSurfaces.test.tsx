import React, { createRef } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '../../i18n';
import type { Tab } from '../../nav';
import { ModuleId, ModuleState } from '../../shared/modules';
import { moduleRows, StaticModules } from '../../shared/modules/moduleFixtures';
import EnterpriseAuthPanel from '../EnterpriseAuthPanel';
import { unavailableSteps } from '../firstrun/useFirstRun';
import { consoleKeeper } from '../remote/consoleKeeper';
import { previewOf } from '../remote/sftp/preview/previewKinds';
import { sftpMenu } from '../remote/sftp/sftpMenu';
import AiGuideButton from '../terminal/AiGuideButton';
import DictationSettings from '../terminal/dictation/DictationSettings';
import { TerminalSettingsProvider } from '../terminal/settings';
import StartMenu from '../terminal/StartMenu';
import { TerminalWindowsProvider, useTerminalWindows } from '../terminal/TerminalWindows';

// The surfaces of a module outside the remote workspace's own page: hidden,
// and not asked for, while the module is off or hidden by the account.
jest.mock('../terminal/TerminalView', () => {
  const react = require('react');
  return { __esModule: true, default: react.forwardRef(() => react.createElement('div', { 'data-testid': 'fake-terminal' })) };
});
jest.mock('../remote/lazyConsoles', () => {
  const react = require('react');
  const fake = (protocol: string) => () => react.createElement('div', { 'data-testid': `fake-${protocol}` });
  return { RdpConsoleView: fake('rdp'), VncConsoleView: fake('vnc'), ConsoleSuspense: ({ children }: { children: unknown }) => children };
});
jest.mock('../remote/ConsoleShareModal', () => () => null);
jest.mock('../ApiTokensPanel', () => () => <div data-testid="api-tokens" />);

const CONSOLES = [{ name: 'vm-a', label: 'ubuntu-desk', builtin: false, protocol: 'vnc', host: '10.0.5.2' }];
const mockAsked: string[] = [];
jest.mock('../../shared/api/useApi', () => ({
  sessionSubject: () => null,
  useApi: (endpoint: string) => { if (endpoint) mockAsked.push(endpoint); return { data: null, loading: false, error: null, refetch: () => {} }; },
  apiPost: () => Promise.resolve({ success: true, data: null, message: '' }),
  apiRequest: (path: string) => {
    mockAsked.push(path);
    const data = path === '/api/remote/consoles' ? CONSOLES : path === '/api/users/me' ? { role: 'admin' }
      : path === '/api/terminal/sessions' || path === '/api/remote-servers' ? [] : path === '/api/terminal/dictation/settings' ? { available: false, language: 'korean' } : null;
    return Promise.resolve({ success: true, data, message: '' });
  },
}));

type States = Partial<Record<ModuleId, ModuleState>>;
const within = (states: States, node: React.ReactNode, mine: Partial<Record<ModuleId, boolean>> = {}) => (
  <I18nProvider><StaticModules rows={moduleRows(states, mine)}>{node}</StaticModules></I18nProvider>
);
const asked = (part: string) => mockAsked.some((path) => path.includes(part));

beforeEach(() => { localStorage.clear(); localStorage.setItem('nabiman_lang', 'ko'); mockAsked.length = 0; });
afterEach(() => { consoleKeeper.dropAll(); });

describe('the start menu’s consoles', () => {
  const show = (states: States, mine = {}) => {
    render(within(states, <StartMenu windows={[]} open={jest.fn()} openConsole={jest.fn()} />, mine));
    fireEvent.click(screen.getByRole('button', { name: /창 0/ }));
  };

  it('are listed while the console module is on', async () => {
    show({});
    expect(await screen.findByText('ubuntu-desk')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'VM 콘솔' })).toBeInTheDocument();
  });

  it.each<[string, States, Partial<Record<ModuleId, boolean>>]>([
    ['off', { console: 'off' }, {}],
    ['hidden by the account', { console: 'optional' }, { console: false }],
  ])('are not listed, nor asked for, while it is %s', async (_name, states, mine) => {
    show(states, mine);
    await waitFor(() => expect(asked('/api/terminal/sessions')).toBe(true));
    await waitFor(() => expect(screen.getByRole('group', { name: /실행 중/ })).toBeInTheDocument());
    expect(screen.queryByRole('group', { name: 'VM 콘솔' })).not.toBeInTheDocument();
    expect(screen.queryByText('ubuntu-desk')).not.toBeInTheDocument();
    expect(asked('/api/remote/consoles')).toBe(false);
  });
});

describe('console windows', () => {
  function Opener() {
    const { openConsole } = useTerminalWindows();
    return <button onClick={() => openConsole(CONSOLES[0] as never)}>open</button>;
  }
  const desktop = (states: States) => within(states,
    <TerminalSettingsProvider><TerminalWindowsProvider owner="kim"><Opener /></TerminalWindowsProvider></TerminalSettingsProvider>);
  const frames = () => document.querySelectorAll('.term-window');

  it('are put away while the module is off and come back with it', () => {
    const view = render(desktop({}));
    fireEvent.click(screen.getByText('open'));
    expect(frames()).toHaveLength(1);
    view.rerender(desktop({ console: 'off' }));
    expect(frames()).toHaveLength(0);
    expect(document.querySelectorAll('.term-taskbar-item')).toHaveLength(0);
    view.rerender(desktop({}));
    expect(frames()).toHaveLength(1);
  });

  it('cannot be opened while the module is off', () => {
    render(desktop({ console: 'off' }));
    fireEvent.click(screen.getByText('open'));
    expect(frames()).toHaveLength(0);
    expect(asked('/api/remote/consoles')).toBe(false);
  });
});

describe('API keys', () => {
  it('have their tab under enterprise authentication while the public API module is on', () => {
    render(within({}, <EnterpriseAuthPanel />));
    fireEvent.click(screen.getByRole('button', { name: 'API 키 관리' }));
    expect(screen.getByTestId('api-tokens')).toBeInTheDocument();
  });

  it('have none while it is off', () => {
    render(within({ 'public-api': 'off' }, <EnterpriseAuthPanel />));
    expect(screen.queryByRole('button', { name: 'API 키 관리' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('api-tokens')).not.toBeInTheDocument();
  });
});

describe('the AI guide', () => {
  const guide = (states: States) => render(within(states,
    <AiGuideButton variant="head" sessionId="pty_a" handle={createRef()} connected />));

  it('has its button on a terminal while the Claude module is on', async () => {
    guide({});
    expect(await screen.findByRole('button', { name: /AI 안내/ })).toBeInTheDocument();
  });

  it('has none while it is off', async () => {
    const { container } = guide({ claude: 'off' });
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(asked('/api/orchestration/guide')).toBe(false);
  });
});

describe('dictation settings', () => {
  it('are asked for while the voice module is on', async () => {
    render(within({}, <DictationSettings />));
    await waitFor(() => expect(asked('/api/terminal/dictation/settings')).toBe(true));
  });

  it('are neither shown nor asked for while it is off', () => {
    const { container } = render(within({ voice: 'off' }, <DictationSettings />));
    expect(container).toBeEmptyDOMElement();
    expect(asked('/api/terminal/dictation')).toBe(false);
  });
});

describe('office documents in the file panel', () => {
  const entry = (name: string) => ({ name, kind: 'file', to_dir: false, size: 10, mtime: 0, mode: 0o644 }) as never;
  const menu = (name: string, office: boolean) => sftpMenu({
    t: (key: string) => key, selected: new Set<string>(), chosen: [], pathOf: (n: string) => `/home/${n}`, office, writable: true, here: '/home', showHidden: false,
    quoted: () => '', edit: jest.fn(), pickFiles: jest.fn(), pickFolder: jest.fn(), saveFolder: jest.fn(), download: jest.fn(),
    refresh: jest.fn(), toggleHidden: jest.fn(), preview: jest.fn(), open: jest.fn(), attrs: jest.fn(), properties: jest.fn(), remove: jest.fn(),
  } as never, entry(name)).map((item) => item.key);

  it('are previewed while the preview module is on', () => {
    expect(previewOf('보고서.docx')?.kind).toBe('office');
    expect(previewOf('표.hwpx', true)?.kind).toBe('office');
    expect(menu('보고서.docx', true)).toContain('preview');
  });

  it('are downloaded like any other file while it is off; other previews stay', () => {
    expect(previewOf('보고서.docx', false)).toBeNull();
    expect(previewOf('표.hwpx', false)).toBeNull();
    expect(previewOf('사진.png', false)?.kind).toBe('image');
    expect(previewOf('문서.pdf', false)?.kind).toBe('pdf');
    expect(menu('보고서.docx', false)).not.toContain('preview');
    expect(menu('보고서.docx', false)).toContain('download');
    expect(menu('사진.png', false)).toContain('preview');
  });
});

describe('the first-run checklist', () => {
  it('leaves the orchestration guide out while the Claude module is off or hidden', () => {
    expect(unavailableSteps(new Set())).toEqual([]);
    expect(unavailableSteps(new Set(), false)).toEqual(['guide']);
    expect(unavailableSteps(new Set<Tab>(['backup']), false)).toEqual(['backup', 'guide']);
  });
});
