// Test support: a pretend MEC API for page tests, answering by path the way
// the real one does (envelope, meta.request_id, error details).
import React from 'react';
import { render } from '@testing-library/react';
import { I18nProvider } from '../../i18n';
import { fetchWithRefresh } from '../../shared/api/useApi';
import { resetMecAccessForTests } from '../../hooks/mec/useMecAccess';

const meta = { timestamp: '2026-11-30T00:00:00Z', request_id: 'req-1a2b3c4d' };

export const ok = (data: unknown) => ({ status: 200, body: { data, meta: Array.isArray(data) ? { ...meta, total: data.length } : meta, error: null } });

/** An error answer exactly as `from_service_error` writes it. */
export function failed(status: number, code: string, message: string, details: Record<string, string> = {}) {
  return { status, body: { data: null, meta, error: { code, message, details: { kind: code, ...details } } } };
}

export const notConfigured = (system: string, hint: string) =>
  failed(503, 'UNAVAILABLE', `unavailable: ${system}: ${hint}`, { system, reason: 'not_configured' });

export const unreachable = (system: string, why: string) =>
  failed(502, 'UPSTREAM_ERROR', `upstream ${system} error: ${why}`, { system, reason: 'unreachable' });

export const health = (canWrite: boolean | null, axgateReadOnly = false) => ok({
  axgate_read_only: axgateReadOnly,
  kubernetes: { connected: true, endpoint: 'https://10.0.0.1:443/', latency_ms: 5, error: null, reason: null, can_write: canWrite },
  rancher: { connected: false, endpoint: '-', error: 'unavailable: rancher: configure URL and token', reason: 'not_configured' },
  axgate: { connected: false, endpoint: '-', error: 'unavailable: axgate: configure SSH connection credentials', reason: 'not_configured' },
  harbor: { connected: false, endpoint: '-', error: 'unavailable: harbor: configure URL and credentials', reason: 'not_configured' },
  mode: 'auto',
});

type Answer = { status: number; body: unknown };

/** Routes requests by path (longest match wins); unlisted paths answer 404. Returns the calls made. */
export function serve(routes: Record<string, Answer>, role = 'admin') {
  const all: Record<string, Answer> = {
    '/api/users/me': { status: 200, body: { success: true, data: { role, status: 'active' } } },
    '/api/mec/v1/health/summary': health(true),
    ...routes,
  };
  const calls: { path: string; method: string }[] = [];
  (fetchWithRefresh as jest.Mock).mockImplementation(async (url: string, init?: RequestInit) => {
    calls.push({ path: url, method: init?.method || 'GET' });
    const key = Object.keys(all).filter((k) => url.startsWith(k)).sort((a, b) => b.length - a.length)[0];
    const answer = key ? all[key] : failed(404, 'NOT_FOUND', 'not found');
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  });
  return calls;
}

export function show(page: React.ReactElement) {
  resetMecAccessForTests();
  localStorage.setItem('nabiman_lang', 'ko');
  return render(<I18nProvider>{page}</I18nProvider>);
}

/** No response body may reach the page as text. */
export function expectNoRawJson() {
  const text = document.body.textContent || '';
  expect(text).not.toContain('{"data"');
  expect(text).not.toContain('"request_id"');
  expect(text).not.toContain('"error"');
  expect(text).not.toContain('req-1a2b3c4d');
}
