import { useCallback, useEffect, useState } from 'react';
import { useApi } from '../../shared/api/useApi';
import { reloadPage } from './reloadPage';
import { DemoKind, demoInHash, leaveDemo, useDemoFeed } from './updateDemo';
import { acknowledge, acknowledged } from './updatePlayback';
import { UpdateWatch } from './useUpdateStatus';
import { ENDED, UpdateRun } from './updateTypes';

/** A run that ended this recently and was not confirmed is shown again when the tab opens. */
export const RECENT_MS = 10 * 60 * 1000;

export interface UpdateShowControl {
  /** What the staged view shows; null when it is closed. */
  feed: { run: UpdateRun; away: boolean; lost: boolean } | null;
  /** 확인: remember the run and load the page again. */
  confirm: () => void;
  /** Close the view and leave the run to the plain list. */
  background: () => void;
  /** A run was just started from this page: show it, whatever was closed before. */
  reopen: () => void;
}

interface Me { role: string; scope_restricted: boolean; memberships: unknown[] }

/**
 * Decides when the staged view is open: while a run is in progress (started
 * here, or found running when the tab opens), through the restart, and for a
 * run that ended a short while ago until someone presses 확인. A demo run
 * asked for in the address takes its place, for an unrestricted administrator.
 */
export function useUpdateShow(watch: UpdateWatch): UpdateShowControl {
  const [hidden, setHidden] = useState(false);
  const [asked, setAsked] = useState<DemoKind | null>(demoInHash);
  useEffect(() => {
    const changed = () => setAsked(demoInHash());
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  const { data: me } = useApi<Me>(asked ? '/api/users/me' : '');
  const allowed = Boolean(asked && me && me.role === 'admin' && !me.scope_restricted && !me.memberships?.length);
  const demo = useDemoFeed(allowed ? asked : null);

  const data = watch.data;
  const live = data?.progress ?? watch.result ?? null;
  const last = data?.last_run ?? null;
  const recent = !live && last && (ENDED.includes(last.stage) || last.interrupted) && !acknowledged(last.started_at)
    && Date.now() - Date.parse(last.updated_at) < RECENT_MS ? last : null;
  const run = live ?? recent;

  const confirm = useCallback(() => {
    if (demo) leaveDemo(); else if (run) acknowledge(run.started_at);
    reloadPage();
  }, [demo, run]);
  const background = useCallback(() => {
    if (demo) { leaveDemo(); setAsked(null); } else setHidden(true);
  }, [demo]);
  const reopen = useCallback(() => setHidden(false), []);

  const feed = demo ? { ...demo, lost: false }
    : run && !hidden ? { run, away: watch.reconnecting, lost: watch.lost } : null;
  return { feed, confirm, background, reopen };
}
