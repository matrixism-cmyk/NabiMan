import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { I18nProvider } from '../../i18n';
import { ModuleId, ModuleState } from '../../shared/modules';
import { moduleRows, StaticModules } from '../../shared/modules/moduleFixtures';
import { TerminalSettingsProvider } from '../terminal/settings';
import { TerminalWindowsProvider } from '../terminal/TerminalWindows';
import RemoteWorkspace from './RemoteWorkspace';

// What the remote workspace shows of each module, and that a module which is
// off or hidden is neither drawn nor asked for. The pieces themselves have
// their own tests; the parts that would dial out are stood in for.
const SESSIONS = [
  { id: 'pty_a', label: 'local', owner: 'admin', ws_count: 1, shared: false, age_secs: 120, timeout_secs: 0, scrollback: 5000,
    keepalive: true, alive: true, state: 'alive', title: '작업', preview: '',
    claude: [{ name: 'lead', ref: 'abc123', address: 'lead [abc123]', cwd: '/', busy: true }], busy: true, directs: [], orchestrator: true },
];
const CONSOLES = [{ name: 'vm-a', label: 'Windows 11', builtin: false, protocol: 'vnc', host: '10.0.0.5' }];

jest.mock('../terminal/TerminalView', () => {
  const react = require('react');
  return {
    __esModule: true,
    default: react.forwardRef(function FakeTerminalView(props: { onSessionId?: (id: string) => void }) {
      const { onSessionId } = props;
      react.useEffect(() => { onSessionId?.('pty_a'); }, [onSessionId]);
      return react.createElement('div', { 'data-testid': 'terminal' });
    }),
  };
});
jest.mock('./MultiServerDashboard', () => () => <div data-testid="summary" />);
jest.mock('./RecordingsView', () => () => <div data-testid="recordings" />);
jest.mock('./SerialView', () => () => <div data-testid="serial" />);
jest.mock('./graph/SessionGraphView', () => () => <div data-testid="graph" />);
const mockSerialWorkspace = jest.fn();
jest.mock('./useSerialWorkspace', () => ({ useSerialWorkspace: (...args: unknown[]) => mockSerialWorkspace(...args) }));
const mockDictationSetup = jest.fn();
jest.mock('../terminal/dictation/sockets', () => ({
  dictationSetup: () => mockDictationSetup(), openAccountDictation: jest.fn(), forgetDictationAvailability: jest.fn(),
}));
jest.mock('../terminal/dictation/DictationButton', () => () => <button data-testid="microphone" />);

const mockAsked: string[] = [];
jest.mock('../../shared/api/useApi', () => ({
  sessionSubject: () => null,
  useApi: (endpoint: string) => {
    if (endpoint) mockAsked.push(endpoint);
    return {
      data: endpoint.includes('/api/terminal/sessions') ? SESSIONS
        : endpoint === '/api/remote/consoles' ? CONSOLES
        : endpoint === '/api/users/me' ? { role: 'admin' }
        : endpoint.includes('/api/remote-servers') ? [] : null,
      loading: false, error: null, refetch: () => {},
    };
  },
  apiPost: () => Promise.resolve({ success: true, data: null, message: '' }),
  apiRequest: (path: string) => {
    mockAsked.push(path);
    const data = path === '/api/users/me' ? { role: 'admin' } : path.endsWith('/claude') ? { claude: SESSIONS[0].claude, busy: true } : null;
    return Promise.resolve({ success: true, data, message: '' });
  },
  apiDelete: () => Promise.resolve({ success: true, data: null, message: '' }),
  fetchWithRefresh: () => Promise.resolve(new Response('{}')),
}));

const workspace = (states: Partial<Record<ModuleId, ModuleState>> = {}, mine: Partial<Record<ModuleId, boolean>> = {}) => render(
  <I18nProvider>
    <StaticModules rows={moduleRows(states, mine)}>
      <TerminalSettingsProvider><TerminalWindowsProvider><RemoteWorkspace /></TerminalWindowsProvider></TerminalSettingsProvider>
    </StaticModules>
  </I18nProvider>,
);
const rail = () => document.querySelector('.rw-rail') as HTMLElement;
const tabs = () => within(document.querySelector('.rw-tabs') as HTMLElement);
const asked = (part: string) => mockAsked.some((path) => path.includes(part));
/** Joins the running local session: the terminal pane and its header actions. */
const openTerminal = async () => {
  fireEvent.click(within(rail()).getByText('로컬 셸'));
  fireEvent.click(screen.getByRole('button', { name: '참여' }));
  await screen.findByTestId('terminal');
};

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  localStorage.setItem('nabiman_lang', 'ko');
  mockAsked.length = 0;
  mockSerialWorkspace.mockReset();
  mockDictationSetup.mockReset();
  mockDictationSetup.mockResolvedValue({ available: true, endpoint_ms: 800, auto_enter: false, voice_lock: false, voice_reply: false });
});

describe('VM consoles', () => {
  it('are listed in the rail while the module is on', () => {
    workspace();
    expect(within(rail()).getByText('VM 콘솔')).toBeInTheDocument();
    expect(within(rail()).getByText('Windows 11')).toBeInTheDocument();
    expect(asked('/api/remote/consoles')).toBe(true);
  });

  it.each<[string, Partial<Record<ModuleId, ModuleState>>, Partial<Record<ModuleId, boolean>>]>([
    ['off', { console: 'off' }, {}],
    ['hidden by the account', { console: 'optional' }, { console: false }],
  ])('are not there and not asked for while the module is %s', (_name, states, mine) => {
    workspace(states, mine);
    expect(within(rail()).queryByText('VM 콘솔')).not.toBeInTheDocument();
    expect(within(rail()).queryByText('Windows 11')).not.toBeInTheDocument();
    expect(asked('/api/remote/consoles')).toBe(false);
  });

  it('a console that was selected falls back to the overview when the module goes', () => {
    localStorage.setItem('nabiman_remote_selection', JSON.stringify({ kind: 'console', vm: 'vm-a', label: 'Windows 11', builtin: false }));
    workspace({ console: 'off' });
    expect(screen.getByTestId('summary')).toBeInTheDocument();
  });
});

describe('session recordings', () => {
  it('have a tab while the module is on', () => {
    workspace();
    fireEvent.click(tabs().getByText('세션 기록'));
    expect(screen.getByTestId('recordings')).toBeInTheDocument();
  });

  it('have no tab and no page while it is off', () => {
    workspace({ recording: 'off' });
    expect(tabs().queryByText('세션 기록')).not.toBeInTheDocument();
    expect(screen.queryByTestId('recordings')).not.toBeInTheDocument();
  });
});

describe('the serial bridge', () => {
  it('has a tab and keeps its devices while the module is on', () => {
    workspace();
    fireEvent.click(tabs().getByText('시리얼'));
    expect(screen.getByTestId('serial')).toBeInTheDocument();
    expect(mockSerialWorkspace.mock.calls.at(-1)?.[0]).toBe(true);
  });

  it('has no tab, and bridges nothing, while it is off', () => {
    workspace({ serial: 'off' });
    expect(tabs().queryByText('시리얼')).not.toBeInTheDocument();
    expect(mockSerialWorkspace.mock.calls.every(([enabled]) => enabled === false)).toBe(true);
  });

  it('the devices button of a local terminal goes with it', async () => {
    const on = workspace();
    await openTerminal();
    expect(await screen.findByRole('button', { name: /장치/ })).toBeInTheDocument();
    on.unmount();
    workspace({ serial: 'off' });
    await openTerminal();
    expect(screen.queryByRole('button', { name: /장치/ })).not.toBeInTheDocument();
  });
});

describe('Claude orchestration', () => {
  const openSessions = () => fireEvent.click(tabs().getByRole('button', { name: /^세션( \d+)?$/ }));

  it('shows addresses, the view switch and the start button while the module is on', () => {
    workspace();
    openSessions();
    expect(screen.getByRole('group', { name: '보기 방식' })).toBeInTheDocument();
    expect(screen.getByText('＋ Claude 세션')).toBeInTheDocument();
    expect(document.querySelector('.claude-addr')).not.toBeNull();
    expect(document.querySelector('.session-work-badge')).not.toBeNull();
  });

  it.each<[string, Partial<Record<ModuleId, ModuleState>>, Partial<Record<ModuleId, boolean>>]>([
    ['off', { claude: 'off' }, {}],
    ['hidden by the account', { claude: 'optional' }, { claude: false }],
  ])('shows the plain session list while the module is %s', (_name, states, mine) => {
    workspace(states, mine);
    openSessions();
    expect(screen.getByText('작업')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: '보기 방식' })).not.toBeInTheDocument();
    expect(screen.queryByText('＋ Claude 세션')).not.toBeInTheDocument();
    expect(document.querySelector('.claude-addr')).toBeNull();
    expect(document.querySelector('.session-work-badge')).toBeNull();
  });

  it('a terminal does not ask for its Claude sessions while the module is off', async () => {
    workspace({ claude: 'off' });
    await openTerminal();
    expect(asked('/claude')).toBe(false);
    expect(asked('/api/orchestration/guide')).toBe(false);
  });
});

describe('dictation', () => {
  it('puts a microphone on the terminal while the voice module is on', async () => {
    workspace();
    await openTerminal();
    expect(await screen.findByTestId('microphone')).toBeInTheDocument();
  });

  it('has no microphone, and does not ask whether dictation is set up, while it is off', async () => {
    workspace({ voice: 'off' });
    await openTerminal();
    expect(screen.queryByTestId('microphone')).not.toBeInTheDocument();
    expect(mockDictationSetup).not.toHaveBeenCalled();
  });

  it('its settings leave the workspace settings while it is hidden', () => {
    workspace({ voice: 'optional' }, { voice: false });
    fireEvent.click(tabs().getByText('환경설정'));
    expect(asked('/api/terminal/dictation/settings')).toBe(false);
    // No empty box is left where the section was.
    expect(document.querySelectorAll('.rw-settings-section')).toHaveLength(1);
  });

  it('its settings are in the workspace settings while it is on', () => {
    workspace();
    fireEvent.click(tabs().getByText('환경설정'));
    expect(document.querySelectorAll('.rw-settings-section')).toHaveLength(2);
    expect(asked('/api/terminal/dictation/settings')).toBe(true);
  });
});
