import { useEffect, useSyncExternalStore } from 'react';
import { fetchWithRefresh } from '../../shared/api/useApi';
import { useT } from '../../shared/i18n';

/**
 * What every MEC page needs to know before it offers a change: whether the
 * cluster connection may write, and whether this account is one that sets the
 * connections up. Asked once and shared by all the pages on screen; asked
 * again when a page opens and the answer is over a minute old.
 */
export interface MecAccess {
  /** `false`: the cluster is connected read-only. `null`: not known (yet). */
  canWrite: boolean | null;
  /** May open MEC settings to connect a missing system. */
  isAdmin: boolean;
  /** The AXGATE connection is set to only look (`mec_axgate_read_only`). */
  axgateReadOnly: boolean;
}

const FRESH_MS = 60_000;
const API_BASE = process.env.REACT_APP_API_URL || '';

let current: MecAccess = { canWrite: null, isAdmin: false, axgateReadOnly: false };
let askedAt = 0;
let asking = false;
const listeners = new Set<() => void>();

function publish(next: MecAccess) {
  if (next.canWrite === current.canWrite && next.isAdmin === current.isAdmin && next.axgateReadOnly === current.axgateReadOnly) return;
  current = next;
  listeners.forEach((l) => l());
}

async function read<T>(path: string): Promise<T | null> {
  try {
    const res = await fetchWithRefresh(`${API_BASE}${path}`);
    if (!res?.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null; // not known; the pages stay as they are
  }
}

async function ask() {
  if (asking || Date.now() - askedAt < FRESH_MS) return;
  asking = true;
  askedAt = Date.now();
  const [health, me] = await Promise.all([
    // Kubernetes alone: the full summary would also log in to the firewall.
    read<{ data?: { kubernetes?: { can_write?: boolean | null }; axgate_read_only?: boolean } }>('/api/mec/v1/health/summary?scope=kubernetes'),
    read<{ data?: { role?: string; status?: string } }>('/api/users/me'),
  ]);
  asking = false;
  const canWrite = health?.data?.kubernetes?.can_write;
  publish({
    // An answer that could not be read leaves the last one standing.
    canWrite: health ? (typeof canWrite === 'boolean' ? canWrite : null) : current.canWrite,
    axgateReadOnly: health ? health.data?.axgate_read_only === true : current.axgateReadOnly,
    isAdmin: me ? me.data?.role === 'admin' && me.data?.status === 'active' : current.isAdmin,
  });
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const snapshot = () => current;

export function useMecAccess(): MecAccess {
  const access = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => { ask(); }, []);
  return access;
}

/**
 * For a control that changes the cluster: `blocked` while the connection is
 * read-only, with the sentence that says why (its tooltip).
 */
export function useMecWrite(system: 'kubernetes' | 'axgate' = 'kubernetes'): { blocked: boolean; why?: string } {
  const { canWrite, axgateReadOnly } = useMecAccess();
  const { t } = useT();
  if (system === 'axgate') return axgateReadOnly ? { blocked: true, why: t('mec.readOnly.whyAxgate') } : { blocked: false };
  return canWrite === false ? { blocked: true, why: t('mec.readOnly.why') } : { blocked: false };
}

/** Tests start from "not known". */
export function resetMecAccessForTests() {
  current = { canWrite: null, isAdmin: false, axgateReadOnly: false };
  askedAt = 0;
  asking = false;
}
