import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import WorkspaceActions from './WorkspaceActions';

jest.mock('../terminal/dictation/AccountDictation', () => () => null);
jest.mock('../terminal/AiGuideButton', () => () => null);
jest.mock('../terminal/SessionNameEdit', () => () => null);
jest.mock('../terminal/ClaudeAddress', () => ({ __esModule: true, default: () => null, useClaudePeers: () => [] }));
jest.mock('../terminal/dictation/useVoiceReply', () => ({ useVoiceReply: () => undefined }));
jest.mock('./SessionDevicesDialog', () => ({ __esModule: true, default: () => null, useSessionDeviceCount: () => 0 }));
jest.mock('./member', () => ({ useSharing: () => ({ sessions: false, files: false }) }));

function show(compact: boolean, status: 'connected' | 'disconnected') {
  const handle = { reconnect: jest.fn(), redraw: jest.fn() };
  const noop = () => {};
  render(<WorkspaceActions compact={compact} viewRef={{ current: handle as never }}
    terminal={{ status, sessionId: 's1', sessionName: 'one' }}
    onRenamed={noop} onNewSession={noop} onDetach={noop} onShareSession={noop} onSettings={noop} />);
  return handle;
}

describe('the terminal toolbar inside the page', () => {
  it('offers reconnect and redraw beside the status', () => {
    const handle = show(false, 'connected');
    fireEvent.click(screen.getByRole('button', { name: /terminal\.reconnect$/ }));
    expect(handle.reconnect).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /terminal\.redraw/ }));
    expect(handle.redraw).toHaveBeenCalledTimes(1);
  });

  it('keeps reconnect usable while disconnected, and redraw off', () => {
    const handle = show(false, 'disconnected');
    fireEvent.click(screen.getByRole('button', { name: /terminal\.reconnect$/ }));
    expect(handle.reconnect).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /terminal\.redraw/ })).toBeDisabled();
  });

  it('has reconnect in the phone sheet', () => {
    const handle = show(true, 'connected');
    fireEvent.click(screen.getByRole('button', { name: /remote\.moreActions/ }));
    fireEvent.click(screen.getByRole('button', { name: /terminal\.reconnect$/ }));
    expect(handle.reconnect).toHaveBeenCalledTimes(1);
  });
});
