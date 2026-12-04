import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '../../i18n';
import { useApi } from '../../shared/api/useApi';
import UpdateBadge from './UpdateBadge';
import { parseNotes } from './ReleaseNotes';

jest.mock('../../shared/api/useApi', () => ({ useApi: jest.fn() }));
const answer = (latest: unknown) => (useApi as jest.Mock).mockReturnValue({ data: latest === undefined ? null : { latest }, loading: false, error: null, refetch: jest.fn() });
const badge = (enabled = true, onOpen = jest.fn()) => <I18nProvider><UpdateBadge enabled={enabled} onOpen={onOpen} /></I18nProvider>;
beforeEach(() => { jest.clearAllMocks(); localStorage.clear(); localStorage.setItem('nabiman_lang', 'ko'); });

it('shows nothing without a newer verified version, and asks nothing for other accounts', () => {
  answer(undefined);
  const { container, rerender } = render(badge());
  expect(container).toBeEmptyDOMElement();
  answer({ version: 'v1.0.0', newer: false });
  rerender(badge());
  expect(container).toBeEmptyDOMElement();
  answer({ version: 'v1.0.1', newer: true });
  rerender(badge(false));
  expect(container).toBeEmptyDOMElement();
  expect(useApi).toHaveBeenLastCalledWith('', 3_600_000);
});

it('names the new version, opens the update screen, and stays dismissed for that version only', () => {
  answer({ version: 'v1.0.1', newer: true });
  const onOpen = jest.fn();
  const { unmount } = render(badge(true, onOpen));
  expect(useApi).toHaveBeenLastCalledWith('/api/system/update', 3_600_000);
  fireEvent.click(screen.getByRole('button', { name: '새 버전 v1.0.1' }));
  expect(onOpen).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '이 버전 알림 닫기' }));
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  unmount();
  // A reload: still put away. The next version: shown again.
  const again = render(badge());
  expect(again.container).toBeEmptyDOMElement();
  again.unmount();
  answer({ version: 'v1.0.2', newer: true });
  render(badge());
  expect(screen.getByRole('button', { name: '새 버전 v1.0.2' })).toBeInTheDocument();
});

it('release notes parse into headings, lists with wrapped lines, and paragraphs', () => {
  const blocks = parseNotes('첫 릴리스입니다.\n이어지는 줄.\n\n### 추가\n- 하나\n  이어서\n  - 안쪽\n* 둘\n\n끝.\r\n');
  expect(blocks).toEqual([
    { kind: 'paragraph', text: '첫 릴리스입니다. 이어지는 줄.' },
    { kind: 'heading', text: '추가' },
    { kind: 'list', items: [{ depth: 0, text: '하나 이어서' }, { depth: 1, text: '안쪽' }, { depth: 0, text: '둘' }] },
    { kind: 'paragraph', text: '끝.' },
  ]);
  expect(parseNotes('')).toEqual([]);
});

it('a development build that reports the newest release gets no badge; a newer release does', () => {
  const dev = { version: 'v1.0.2', commit: '230dc32', data_format: 1, arch: 'x86_64', dev_build: true, directory: 'dev-230dc32' };
  (useApi as jest.Mock).mockReturnValue({ data: { current: dev, latest: { version: 'v1.0.2', newer: false } }, loading: false, error: null, refetch: jest.fn() });
  const { container, unmount } = render(badge());
  expect(container).toBeEmptyDOMElement();
  unmount();
  (useApi as jest.Mock).mockReturnValue({ data: { current: dev, latest: { version: 'v1.0.3', newer: true } }, loading: false, error: null, refetch: jest.fn() });
  render(badge());
  expect(screen.getByRole('button', { name: '새 버전 v1.0.3' })).toBeInTheDocument();
});
