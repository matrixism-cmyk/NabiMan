import React, { createRef } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '../../../i18n';
import { TerminalWindowsProvider } from '../../terminal/TerminalWindows';
import type { VmConsole } from '../vncApi';
import ClaudeViews, { ClaudeStartButton } from './ClaudeViews';
import ConsoleViews, { ConsoleViewsHandle } from './ConsoleViews';
import RecordingViews from './RecordingViews';
import SerialViews, { SerialKeeper } from './SerialViews';

// Each feature's own screens are stood in for: what is pinned here is when
// its mount point shows them, and that it shows nothing otherwise.
jest.mock('../RecordingsView', () => () => <div data-testid="recordings" />);
jest.mock('../SerialView', () => () => <div data-testid="serial" />);
const mockSerialWorkspace = jest.fn();
jest.mock('../useSerialWorkspace', () => ({ useSerialWorkspace: (...args: unknown[]) => mockSerialWorkspace(...args) }));
jest.mock('../ClaudeStartDialog', () => (props: { onStart: (start: { title: string }) => void }) => (
  <button data-testid="claude-dialog" onClick={() => props.onStart({ title: 'lead' })}>start</button>
));
jest.mock('../ConsoleArea', () => (props: { selection: { kind: string } }) => <div data-testid="console-area">{props.selection.kind}</div>);
jest.mock('../ConsoleAccessModal', () => (props: { console: string }) => <div data-testid="console-access">{props.console}</div>);
jest.mock('../ConsoleShareModal', () => () => <div data-testid="console-share" />);
const mockOpenTerminal = jest.fn();
jest.mock('../../terminal/TerminalWindows', () => {
  const actual = jest.requireActual('../../terminal/TerminalWindows');
  return { ...actual, useTerminalWindows: () => ({ ...actual.useTerminalWindows(), openTerminal: mockOpenTerminal }) };
});

// The windows provider draws its own task bar, so the mount point gets a box of its own to be empty in.
const within = (node: React.ReactNode) => {
  const view = render(
    <I18nProvider><TerminalWindowsProvider owner="kim"><div data-testid="mount">{node}</div></TerminalWindowsProvider></I18nProvider>,
  );
  return { ...view, container: screen.getByTestId('mount') };
};
const WIN: VmConsole = { name: 'win11', label: 'Windows 11', builtin: true, protocol: 'rdp' } as VmConsole;

beforeEach(() => { localStorage.clear(); localStorage.setItem('nabiman_lang', 'ko'); jest.clearAllMocks(); });

describe('recordings mount point', () => {
  it('shows the recordings only on their tab', () => {
    const { container, rerender } = render(<RecordingViews view="sessions" />);
    expect(container).toBeEmptyDOMElement();
    rerender(<RecordingViews view="recordings" />);
    expect(screen.getByTestId('recordings')).toBeInTheDocument();
  });
});

describe('serial mount point', () => {
  it('shows the serial view only on its tab', () => {
    const { container, rerender } = render(<SerialViews view="recordings" />);
    expect(container).toBeEmptyDOMElement();
    rerender(<SerialViews view="serial" />);
    expect(screen.getByTestId('serial')).toBeInTheDocument();
  });

  it('keeps the bridge going without showing anything', () => {
    const sessions = [{ id: 's1', alive: true, label: 'local' }];
    const { container } = within(<SerialKeeper enabled sessions={sessions} />);
    expect(container).toBeEmptyDOMElement();
    expect(mockSerialWorkspace).toHaveBeenCalledWith(true, expect.any(Function), sessions);
  });
});

describe('claude mount point', () => {
  it('shows nothing until the dialog is asked for', () => {
    const { container } = within(<ClaudeViews open={false} onClose={jest.fn()} onStarted={jest.fn()} />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByTestId('claude-dialog')).toBeNull();
  });

  it('starts the session in a window, closes, and has the lists catch up', () => {
    jest.useFakeTimers();
    const onClose = jest.fn(); const onStarted = jest.fn();
    within(<ClaudeViews open onClose={onClose} onStarted={onStarted} />);
    fireEvent.click(screen.getByTestId('claude-dialog'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockOpenTerminal).toHaveBeenCalledWith({ kind: 'local', start: { title: 'lead' } }, { title: 'lead' });
    expect(onStarted).not.toHaveBeenCalled();
    act(() => { jest.advanceTimersByTime(1500); });
    expect(onStarted).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  it('has a button that asks for the dialog', () => {
    const onClick = jest.fn();
    within(<ClaudeStartButton onClick={onClick} />);
    fireEvent.click(screen.getByRole('button', { name: /Claude/ }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('console mount point', () => {
  const mount = (selection: React.ComponentProps<typeof ConsoleViews>['selection']) => {
    const ref = createRef<ConsoleViewsHandle>();
    const select = jest.fn(); const showWork = jest.fn();
    const view = within(
      <ConsoleViews ref={ref} selection={selection} consoles={[WIN]} canManage select={select} showWork={showWork} refetch={jest.fn()} />,
    );
    return { ref, select, showWork, ...view };
  };

  it('shows nothing while no console is selected, and still answers the rail', () => {
    const { container, ref, select, showWork } = mount({ kind: 'overview' });
    expect(container).toBeEmptyDOMElement();
    act(() => { void ref.current?.act(WIN, 'open'); });
    expect(select).toHaveBeenCalledWith({ kind: 'console', vm: 'win11', label: 'Windows 11', builtin: true });
    expect(showWork).toHaveBeenCalled();
  });

  it('opens its dialogs whatever is selected', () => {
    const { ref } = mount({ kind: 'local' });
    expect(screen.queryByTestId('console-area')).toBeNull();
    act(() => { void ref.current?.act(WIN, 'access'); });
    expect(screen.getByTestId('console-access')).toHaveTextContent('win11');
  });

  it('shows the console area for a console and for its form', () => {
    const first = mount({ kind: 'console', vm: 'win11', label: 'Windows 11', builtin: true });
    expect(screen.getByTestId('console-area')).toHaveTextContent('console');
    first.unmount();
    mount({ kind: 'console-form', edit: null });
    expect(screen.getByTestId('console-area')).toHaveTextContent('console-form');
  });
});
