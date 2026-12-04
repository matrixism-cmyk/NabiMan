import { useEffect, useState } from 'react';
import { POLL_MS } from './useUpdateStatus';
import { UpdateRun } from './updateTypes';

/**
 * A made-up run for looking at the update view without updating anything:
 * #system/systemUpdate?demo=update (or rollback, failed, rolledback, fast).
 * The times are the ones measured on a real host — eight seconds in all, with
 * the server away for two — and the view sees them as the page really would,
 * one answer every POLL_MS.
 */
export type DemoKind = 'update' | 'rollback' | 'failed' | 'rolledback' | 'fast';
export const DEMO_KINDS: DemoKind[] = ['update', 'rollback', 'failed', 'rolledback', 'fast'];

interface Script {
  action: UpdateRun['action'];
  from: string;
  to: string;
  /** [milliseconds after the start, stage] */
  beats: [number, string][];
  /** While the server does not answer. */
  away: [number, number] | null;
  error?: string;
  snapshot?: string;
}

const SNAPSHOT = '/var/lib/nabiman-update/snapshots/pre-v1.0.2-20261204-101502';
const SCRIPTS: Record<DemoKind, Script> = {
  update: { action: 'update', from: 'v1.0.1', to: 'v1.0.2', away: [7000, 9000], snapshot: SNAPSHOT,
    beats: [[300, 'download'], [5300, 'verify'], [5700, 'backup'], [6700, 'switch'], [7000, 'restart'], [9000, 'health'], [9600, 'done']] },
  fast: { action: 'update', from: 'v1.0.1', to: 'v1.0.2', away: null, snapshot: SNAPSHOT,
    beats: [[100, 'download'], [600, 'verify'], [700, 'backup'], [1200, 'switch'], [1300, 'restart'], [1700, 'health'], [1900, 'done']] },
  rollback: { action: 'rollback', from: 'v1.0.2', to: 'v1.0.1', away: [600, 2600],
    beats: [[300, 'switch'], [600, 'restart'], [2600, 'health'], [3200, 'done']] },
  failed: { action: 'update', from: 'v1.0.1', to: 'v1.0.2', away: null,
    error: 'signature check failed: nabiman-linux-x86_64.tar.gz does not match the signed SHA256SUMS; nothing was changed',
    beats: [[300, 'download'], [5300, 'verify'], [5600, 'failed']] },
  rolledback: { action: 'update', from: 'v1.0.1', to: 'v1.0.2', away: [7000, 9000], snapshot: SNAPSHOT,
    error: 'v1.0.2 did not come up healthy within 60s; rolled back to v1.0.1, which answers',
    beats: [[300, 'download'], [5300, 'verify'], [5700, 'backup'], [6700, 'switch'], [7000, 'restart'], [9000, 'health'], [13000, 'rolled_back']] },
};

// The updater writes whole seconds.
const stamp = (ms: number) => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z');

/** What the server would answer `elapsed` milliseconds into the made-up run. */
export function demoAt(kind: DemoKind, start: number, elapsed: number): { run: UpdateRun; away: boolean } {
  const script = SCRIPTS[kind];
  const seen = script.beats.filter(([at]) => at <= elapsed);
  const stage = seen.length ? seen[seen.length - 1][1] : 'requested';
  const ended = ['done', 'failed', 'rolled_back'].includes(stage);
  const reached = (name: string) => seen.some(([, s]) => s === name);
  return {
    away: Boolean(script.away && elapsed >= script.away[0] && elapsed < script.away[1]),
    run: {
      action: script.action, stage, from: script.from, to: script.to, started_at: stamp(start),
      updated_at: stamp(start + (seen.length ? seen[seen.length - 1][0] : 0)),
      error: ended && script.error ? script.error : null, running: !ended, interrupted: false, requested_by: 'admin',
      snapshot: script.snapshot && reached('backup') ? script.snapshot : null,
      stages: seen.map(([at, name]) => ({ stage: name, at: stamp(start + at) })),
    },
  };
}

/** The made-up run as it goes, asked about as often as the real one. Null when no demo is on. */
export function useDemoFeed(kind: DemoKind | null): { run: UpdateRun; away: boolean } | null {
  const [state, setState] = useState<{ kind: DemoKind; start: number; elapsed: number } | null>(null);
  useEffect(() => {
    if (!kind) { setState(null); return undefined; }
    const start = Date.now();
    setState({ kind, start, elapsed: 0 });
    const last = SCRIPTS[kind].beats[SCRIPTS[kind].beats.length - 1][0];
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - start;
      setState({ kind, start, elapsed });
      if (elapsed >= last) window.clearInterval(timer);
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [kind]);
  return state && state.kind === kind ? demoAt(state.kind, state.start, state.elapsed) : null;
}

/** The demo asked for in the address, if any: "#system/systemUpdate?demo=update". */
export function demoInHash(): DemoKind | null {
  const asked = /[?&]demo=([a-z]+)/.exec(window.location.hash)?.[1];
  return DEMO_KINDS.find((kind) => kind === asked) ?? null;
}

/** Takes the demo out of the address, so a reload opens the plain screen. */
export function leaveDemo(): void {
  window.history.replaceState(null, '', window.location.hash.split('?')[0] || '#');
}
