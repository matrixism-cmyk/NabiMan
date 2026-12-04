import React, { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '../../i18n';
import { apiRequest } from '../api/useApi';
import MyViewButton from './MyView';
import { MY_VIEW_EVENT, ModuleRow } from './moduleTypes';
import { asMember, moduleRows, StaticModules } from './moduleFixtures';

jest.mock('../api/useApi', () => ({ apiRequest: jest.fn() }));
const request = apiRequest as jest.Mock;

function Header({ start }: { start: ModuleRow[] }) {
  const [rows, setRows] = useState(start);
  return <I18nProvider><StaticModules rows={rows} accept={setRows}><MyViewButton /></StaticModules></I18nProvider>;
}
const answer = (rows: ModuleRow[]) => ({ success: true, message: 'OK', data: { modules: rows } });
const open = () => fireEvent.click(screen.getByRole('button', { name: '내 화면' }));
const row = (name: string) => within(screen.getByRole('dialog')).getByText(name).closest('li') as HTMLElement;

beforeEach(() => { localStorage.clear(); localStorage.setItem('nabiman_lang', 'ko'); request.mockReset(); });

it('is not in the header while no module is left to each user', () => {
  const { container } = render(<Header start={asMember(moduleRows({ mec: 'off' }))} />);
  expect(container).toBeEmptyDOMElement();
  // Nor does a link to it open anything.
  act(() => { window.dispatchEvent(new Event(MY_VIEW_EVENT)); });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('is not there without a provider either (a page that does not know the modules)', () => {
  const { container } = render(<I18nProvider><MyViewButton /></I18nProvider>);
  expect(container).toBeEmptyDOMElement();
});

it('lists only the modules left to each user, each with a switch', () => {
  render(<Header start={asMember(moduleRows({ voice: 'optional', console: 'optional', mec: 'off' }, { console: false }))} />);
  open();
  const dialog = within(screen.getByRole('dialog', { name: '내 화면' }));
  expect(dialog.getAllByRole('switch')).toHaveLength(2);
  expect(dialog.getByRole('switch', { name: '받아쓰기·음성 보이기' })).toBeChecked();
  expect(dialog.getByRole('switch', { name: 'VM 콘솔 보이기' })).not.toBeChecked();
  expect(dialog.queryByText('서버 관리')).not.toBeInTheDocument();
  // Who has not chosen is told what the default is; who has, can go back to it.
  expect(within(row('받아쓰기·음성')).getByText('기본값(보임)을 따르는 중')).toBeInTheDocument();
  expect(within(row('VM 콘솔')).getByRole('button', { name: '기본값으로' })).toBeInTheDocument();
});

it('saves a switch at once and follows the answer', async () => {
  request.mockResolvedValue(answer(asMember(moduleRows({ voice: 'optional' }, { voice: false }))));
  render(<Header start={asMember(moduleRows({ voice: 'optional' }))} />);
  open();
  fireEvent.click(screen.getByRole('switch', { name: '받아쓰기·음성 보이기' }));
  await waitFor(() => expect(screen.getByRole('switch', { name: '받아쓰기·음성 보이기' })).not.toBeChecked());
  expect(request).toHaveBeenCalledWith('/api/modules/mine', { method: 'PUT', body: JSON.stringify({ choices: { voice: false } }) });
  expect(within(row('받아쓰기·음성')).getByRole('button', { name: '기본값으로' })).toBeInTheDocument();
});

it('“기본값으로” sends no choice (null)', async () => {
  request.mockResolvedValue(answer(asMember(moduleRows({ voice: 'optional' }))));
  render(<Header start={asMember(moduleRows({ voice: 'optional' }, { voice: false }))} />);
  open();
  fireEvent.click(within(row('받아쓰기·음성')).getByRole('button', { name: '기본값으로' }));
  await waitFor(() => expect(screen.getByRole('switch', { name: '받아쓰기·음성 보이기' })).toBeChecked());
  expect(request).toHaveBeenCalledWith('/api/modules/mine', { method: 'PUT', body: JSON.stringify({ choices: { voice: null } }) });
  expect(within(row('받아쓰기·음성')).getByText('기본값(보임)을 따르는 중')).toBeInTheDocument();
});

it('says so when a choice could not be saved, and keeps the switch as it was', async () => {
  request.mockResolvedValue({ success: false, message: '"voice" is not a module left to each user\'s choice', data: null });
  render(<Header start={asMember(moduleRows({ voice: 'optional' }))} />);
  open();
  fireEvent.click(screen.getByRole('switch', { name: '받아쓰기·음성 보이기' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('저장하지 못했습니다');
  expect(screen.getByRole('switch', { name: '받아쓰기·음성 보이기' })).toBeChecked();
});

it('opens from a link elsewhere on the page', () => {
  render(<Header start={asMember(moduleRows({ voice: 'optional' }))} />);
  act(() => { window.dispatchEvent(new Event(MY_VIEW_EVENT)); });
  expect(screen.getByRole('dialog', { name: '내 화면' })).toBeInTheDocument();
});

it('goes from the header when the last optional module stops being one', () => {
  const view = render(<Header start={asMember(moduleRows({ voice: 'optional' }))} />);
  expect(screen.getByRole('button', { name: '내 화면' })).toBeInTheDocument();
  view.unmount();
  render(<Header start={asMember(moduleRows())} />);
  expect(screen.queryByRole('button', { name: '내 화면' })).not.toBeInTheDocument();
});
