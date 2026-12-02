import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiResponse, fetchWithRefresh } from '../../shared/api/useApi';
import { UpdateRun, UpdateStatus } from './updateTypes';

/** How often the page asks while an update runs or the server restarts. */
export const POLL_MS = 2000;
/** Not answering for this long after an update began: say so instead of waiting forever. */
export const GIVE_UP_MS = 10 * 60 * 1000;

export interface UpdateWatch {
  data: UpdateStatus | null;
  loading: boolean;
  /** The first load failed (not a restart in the middle of an update). */
  error: string | null;
  /** An update was started and the server has stopped answering: it is restarting. */
  reconnecting: boolean;
  /** Reconnecting took too long. */
  lost: boolean;
  /** How the run started from this page ended, once known. */
  result: UpdateRun | null;
  /** Take a state the server just answered with (check, apply, rollback). */
  accept: (status: UpdateStatus, started?: boolean) => void;
  clearResult: () => void;
  refetch: () => Promise<void>;
}

async function ask(): Promise<UpdateStatus> {
  const res = await fetchWithRefresh('/api/system/update');
  // A proxy answers 502/503 while the server restarts: that is "not there yet", like no answer.
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json: ApiResponse<UpdateStatus> = await res.json();
  if (!json.success || !json.data) throw new Error(json.message || 'no data');
  return json.data;
}

/**
 * The update state, followed through a restart: while a run is in progress
 * (or was just started here) the page keeps asking; when the server stops
 * answering it is "reconnecting", and when it answers again the run's end
 * is the result.
 */
export function useUpdateStatus(): UpdateWatch {
  const [data, setData] = useState<UpdateStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [lost, setLost] = useState(false);
  const [result, setResult] = useState<UpdateRun | null>(null);
  // Set while this page follows a run: when it began to follow, and what was there before.
  const following = useRef<{ since: number; before: string | null } | null>(null);
  const [watching, setWatching] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const take = useCallback((status: UpdateStatus) => {
    setData(status); setError(null); setReconnecting(false); setLost(false);
    if (status.progress) {
      if (!following.current) following.current = { since: Date.now(), before: status.last_run?.started_at ?? null };
      setWatching(true);
      return;
    }
    const run = following.current;
    if (run) {
      // The run has ended: its end is the last run, if that is not the one from before.
      following.current = null;
      setWatching(false);
      if (status.last_run && status.last_run.started_at !== run.before) setResult(status.last_run);
    }
  }, []);

  const refetch = useCallback(async () => {
    try {
      const status = await ask();
      if (alive.current) take(status);
    } catch (cause) {
      if (!alive.current) return;
      const run = following.current;
      if (run) {
        setReconnecting(true);
        if (Date.now() - run.since > GIVE_UP_MS) { setLost(true); setWatching(false); following.current = null; }
      } else {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [take]);

  useEffect(() => { refetch(); }, [refetch]);
  useEffect(() => {
    if (!watching) return undefined;
    const timer = window.setInterval(refetch, POLL_MS);
    return () => window.clearInterval(timer);
  }, [watching, refetch]);

  const accept = useCallback((status: UpdateStatus, started = false) => {
    if (started && !following.current) {
      following.current = { since: Date.now(), before: status.last_run?.started_at ?? null };
      setResult(null);
      setWatching(true);
    }
    take(status);
  }, [take]);

  return { data, loading, error, reconnecting, lost, result, accept, clearResult: () => setResult(null), refetch };
}
