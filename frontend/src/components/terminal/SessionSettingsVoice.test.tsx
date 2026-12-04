import React from 'react';
import { render, waitFor } from '@testing-library/react';
import { I18nProvider } from '../../i18n';
import { ModuleState } from '../../shared/modules';
import { moduleRows, StaticModules } from '../../shared/modules/moduleFixtures';
import SessionSettingsForm from './SessionSettingsForm';
import { TerminalSettingsProvider } from './settings';

// A session's own settings carry dictation's fields: not while the voice module is off or hidden.
const mockSetup = jest.fn();
jest.mock('./dictation/sockets', () => ({ dictationSetup: () => mockSetup() }));
jest.mock('./sessionSettings', () => {
  // One object for every render, as the real store gives: the form copies it when it changes.
  const entry = { overrides: {}, session: { keepalive: true, timeout_secs: 0 } };
  return { useSessionEntry: () => entry, reloadSession: jest.fn(), saveSessionOverrides: jest.fn() };
});
jest.mock('../../shared/api/useApi', () => ({
  sessionSubject: () => null, apiPost: jest.fn(), apiRequest: () => Promise.resolve({ success: true, data: null, message: '' }),
}));

const form = (voice: ModuleState, mine?: boolean) => render(
  <I18nProvider><StaticModules rows={moduleRows({ voice }, mine === undefined ? {} : { voice: mine })}>
    <TerminalSettingsProvider><SessionSettingsForm sessionId="pty_a" onDone={jest.fn()} /></TerminalSettingsProvider>
  </StaticModules></I18nProvider>,
);

beforeEach(() => {
  localStorage.clear(); localStorage.setItem('nabiman_lang', 'ko');
  mockSetup.mockReset();
  mockSetup.mockResolvedValue({ available: true, endpoint_ms: 1500, auto_enter: false, voice_lock: false, voice_reply: false });
});

it('shows dictation’s fields while the voice module is on', async () => {
  const { container } = form('on');
  await waitFor(() => expect(container.querySelector('label[for="ss-pause"]')).not.toBeNull());
  expect(mockSetup).toHaveBeenCalledTimes(1);
});

it.each<[string, ModuleState, boolean | undefined]>([['off', 'off', undefined], ['hidden by the account', 'optional', false]])(
  'shows the rest, and does not ask about dictation, while it is %s', async (_name, state, mine) => {
    const { container } = form(state, mine);
    await waitFor(() => expect(container.querySelector('.session-settings-form')).not.toBeNull());
    expect(container.querySelector('label[for="ss-pause"]')).toBeNull();
    expect(container.querySelector('label[for="ss-reply"]')).toBeNull();
    expect(mockSetup).not.toHaveBeenCalled();
  });
