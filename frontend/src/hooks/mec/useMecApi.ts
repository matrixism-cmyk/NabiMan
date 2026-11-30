import { useState, useEffect, useCallback, useRef } from 'react';
import { useT } from '../../shared/i18n';
import { MecListResponse, MecResponse } from '../../types/mec';
import { fetchWithRefresh } from '../../shared/api/useApi';
import { useVisibleInterval } from '../../shared/ui/useVisibleInterval';
import { MecApiError, MecIssue, issueFromEnvelope, issueFromResponse, issueOf } from './mecError';

const API_BASE = process.env.REACT_APP_API_URL || '';

async function fetchMec<T>(endpoint: string, init?: RequestInit): Promise<T> {
  // Shared with the main API hook: on an expired access token this refreshes
  // and retries once, and only redirects to login if the refresh token is also
  // gone — so MEC pages no longer surface the raw 401 body on session timeout.
  const res = await fetchWithRefresh(`${API_BASE}${endpoint}`, init);
  if (!res.ok && res.status !== 404) {
    // The body is read for its error code and message, never shown as it is.
    const issue = issueFromResponse(res.status, await res.text());
    const method = (init?.method || 'GET').toUpperCase();
    throw new MecApiError({ ...issue, write: method !== 'GET' && method !== 'HEAD' });
  }
  return res.json() as Promise<T>;
}

export async function mecGet<T>(endpoint: string): Promise<MecResponse<T>> {
  return fetchMec<MecResponse<T>>(endpoint);
}

export async function mecList<T>(endpoint: string): Promise<MecListResponse<T>> {
  const res = await fetchMec<MecListResponse<T> & Pick<MecResponse<T>, 'error'>>(endpoint);
  if (res.error) throw new MecApiError(issueFromEnvelope(res) || { message: 'MEC list request failed' });
  if (!Array.isArray(res.data)) throw new Error('Invalid MEC list response');
  return res;
}

export async function mecPost<T>(endpoint: string, body: object): Promise<MecResponse<T>> {
  return fetchMec<MecResponse<T>>(endpoint, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function mecDelete(endpoint: string, confirmName?: string): Promise<void> {
  await fetchMec(endpoint, {
    method: 'DELETE',
    headers: confirmName ? { 'X-Confirm-Name': confirmName } : undefined,
  });
}

export async function mecPatch<T>(endpoint: string, body: object): Promise<MecResponse<T>> {
  return fetchMec<MecResponse<T>>(endpoint, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

interface UseMecApiResult<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  /** The same failure with its code, system and reason, for `MecNotice`. */
  failure: MecIssue | null;
  refetch: () => Promise<void>;
}

export function useMecApi<T>(endpoint: string, interval?: number): UseMecApiResult<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<MecIssue | null>(null);
  // Read through a ref, so a language change does not fetch again.
  const { t } = useT();
  const tRef = useRef(t);
  tRef.current = t;

  const fetchData = useCallback(async () => {
    if (!endpoint) {
      setLoading(false);
      return;
    }
    try {
      const res = await mecGet<T>(endpoint);
      if (res.error) {
        setFailure(issueFromEnvelope(res) || { message: res.error.message });
      } else if (res.data !== undefined) {
        setData(res.data);
        setFailure(null);
      }
    } catch (e) {
      setFailure(e instanceof Error ? issueOf(e) : { message: tRef.current('common.networkError') });
    } finally {
      setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => { fetchData(); }, [fetchData]);
  // A hidden tab stops polling and catches up the moment it is shown again.
  useVisibleInterval(fetchData, endpoint ? interval : 0);

  return { data, loading, error: failure?.message ?? null, failure, refetch: fetchData };
}

export function useMecList<T>(endpoint: string, interval?: number): UseMecApiResult<T[]> {
  const [data, setData] = useState<T[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<MecIssue | null>(null);
  // Read through a ref, so a language change does not fetch again.
  const { t } = useT();
  const tRef = useRef(t);
  tRef.current = t;

  const fetchData = useCallback(async () => {
    if (!endpoint) {
      setLoading(false);
      return;
    }
    try {
      const res = await mecList<T>(endpoint);
      setData(res.data);
      setFailure(null);
    } catch (e) {
      setData(null);
      setFailure(e instanceof Error ? issueOf(e) : { message: tRef.current('common.networkError') });
    } finally {
      setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => { fetchData(); }, [fetchData]);
  // A hidden tab stops polling and catches up the moment it is shown again.
  useVisibleInterval(fetchData, endpoint ? interval : 0);

  return { data, loading, error: failure?.message ?? null, failure, refetch: fetchData };
}
