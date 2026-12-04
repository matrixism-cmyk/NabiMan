import fs from 'fs';
import path from 'path';
import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { fetchWithRefresh } from '../api/useApi';
import { MODULE_DISABLED_EVENT, MODULE_TABS, ModulesProvider, moduleNameKey, moduleOfTab, useModules } from './index';
import { asMember, moduleRows } from './moduleFixtures';

let rows = moduleRows();
let fetchMock: jest.SpyInstance;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const listCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/api/modules')).length;

function Probe() {
  const m = useModules();
  return <p data-testid="probe">{m.ready ? 'ready' : 'loading'} mec:{String(m.isVisible('mec'))}/{String(m.isEnabled('mec'))} console:{String(m.isVisible('console'))} n:{m.modules.length}</p>;
}

beforeEach(() => {
  rows = moduleRows();
  sessionStorage.clear();
  sessionStorage.setItem('nabiman_token', 'test-session');
  fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/api/modules')) return json(200, { success: true, data: { modules: rows }, message: 'OK' });
    if (url.includes('/api/mec/')) return json(404, { data: null, error: { code: 'MODULE_DISABLED', message: 'off', details: { module: 'mec' } } });
    if (url.includes('/api/rack/')) return json(404, { success: false, message: 'off', data: { code: 'MODULE_DISABLED', module: 'rack' } });
    return json(404, { success: false, message: 'Not found', data: null });
  });
});
afterEach(() => { fetchMock.mockRestore(); jest.useRealTimers(); });

it('shows everything where no provider is mounted', () => {
  render(<Probe />);
  expect(screen.getByTestId('probe')).toHaveTextContent('ready mec:true/true console:true n:0');
});

it('loads the list after signing in and answers from it', async () => {
  rows = moduleRows({ mec: 'off', console: 'optional' }, { console: false });
  render(<ModulesProvider><Probe /></ModulesProvider>);
  expect(screen.getByTestId('probe')).toHaveTextContent('loading');
  await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('ready mec:false/false console:false n:11'));
});

it('takes a module the list leaves out (an ordinary account) as off', async () => {
  rows = asMember(moduleRows({ mec: 'off' }));
  render(<ModulesProvider><Probe /></ModulesProvider>);
  await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('ready mec:false/false console:true n:10'));
});

it('hides nothing when the list cannot be read (an older server)', async () => {
  fetchMock.mockImplementation(async () => json(404, { success: false, message: 'Not found', data: null }));
  render(<ModulesProvider><Probe /></ModulesProvider>);
  await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('ready mec:true/true'));
});

it('does not ask while signed out, and asks once signed in', async () => {
  sessionStorage.clear();
  render(<ModulesProvider><Probe /></ModulesProvider>);
  await act(async () => { await Promise.resolve(); });
  expect(listCalls()).toBe(0);
  sessionStorage.setItem('nabiman_token', 'test-session');
  act(() => { window.dispatchEvent(new Event('nabiman_auth_changed')); });
  await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('ready mec:true/true'));
});

it.each([
  ['NabiMan’s envelope', '/api/rack/status', 'rack'],
  ['MEC’s envelope', '/api/mec/v1/tenants', 'mec'],
])('asks for the list again at once when a call is answered MODULE_DISABLED (%s)', async (_name, url, module) => {
  render(<ModulesProvider><Probe /></ModulesProvider>);
  await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('ready mec:true/true'));
  expect(listCalls()).toBe(1);
  const heard: unknown[] = [];
  const hear = (e: Event) => heard.push((e as CustomEvent).detail?.module);
  window.addEventListener(MODULE_DISABLED_EVENT, hear);
  // The administrator turned MEC off meanwhile; a page still open calls into it.
  rows = moduleRows({ mec: 'off' });
  const res = await fetchWithRefresh(url);
  expect(res.status).toBe(404);
  // The caller still reads its own answer.
  expect(await res.json()).toBeTruthy();
  await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('mec:false/false'));
  expect(heard).toEqual([module]);
  expect(listCalls()).toBe(2);
  window.removeEventListener(MODULE_DISABLED_EVENT, hear);
});

it('does not take an ordinary 404 for a module’s refusal', async () => {
  render(<ModulesProvider><Probe /></ModulesProvider>);
  await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('ready'));
  await fetchWithRefresh('/api/remote-servers/gone');
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  expect(listCalls()).toBe(1);
});

it('asks once for a burst of refusals', async () => {
  render(<ModulesProvider><Probe /></ModulesProvider>);
  await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('ready'));
  await Promise.all([fetchWithRefresh('/api/rack/status'), fetchWithRefresh('/api/rack/layout'), fetchWithRefresh('/api/mec/v1/nodes')]);
  await waitFor(() => expect(listCalls()).toBe(2));
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
  expect(listCalls()).toBe(2);
});

describe('the table of tabs', () => {
  it('is the server’s (backend/src/modules/registry.rs)', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'backend', 'src', 'modules', 'registry.rs'), 'utf8');
    const list = (text: string) => Array.from(text.matchAll(/"([A-Za-z]+)"/g)).map((m) => m[1]);
    const constant = (name: string) => list(source.match(new RegExp(`const ${name}: &\\[&str\\] = &\\[([^;]*)\\];`))![1]);
    const consts: Record<string, string[]> = { HOST_TABS: constant('HOST_TABS'), MEC_TABS: constant('MEC_TABS') };
    const found: Record<string, string[]> = {};
    for (const m of Array.from(source.matchAll(/id: "([a-z-]+)", name: "([A-Za-z.]+)"[\s\S]*?tabs: (&\[[^\]]*\]|[A-Z_]+),/g))) {
      found[m[1]] = m[3].startsWith('&') ? list(m[3]) : consts[m[3]];
      expect(moduleNameKey(m[1])).toBe(m[2]);
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(MODULE_TABS).map(([id, tabs]) => [id, [...tabs]])));
  });

  it('names the module of a tab, and none for a tab of the core', () => {
    expect(moduleOfTab('mecNoc')).toBe('mec');
    expect(moduleOfTab('mecRack')).toBe('rack');
    expect(moduleOfTab('claudeChat')).toBe('voice');
    expect(moduleOfTab('server')).toBeUndefined();
    expect(moduleOfTab('modules')).toBeUndefined();
  });
});
