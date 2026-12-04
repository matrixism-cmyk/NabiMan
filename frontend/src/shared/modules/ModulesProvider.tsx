import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest, hasSession } from '../api/useApi';
import { startVisibleInterval } from '../ui/useVisibleInterval';
import { MODULE_DISABLED_EVENT, ModuleRow } from './moduleTypes';

export interface ModulesValue {
  /** The modules this account is told about; a super administrator is told of all. */
  modules: ModuleRow[];
  /** The list has been asked for and answered (or could not be read). */
  ready: boolean;
  /** Whether this account should see the module: on, or optional and not hidden. */
  isVisible: (id: string) => boolean;
  /** Whether the module is on for the server at all (not off). */
  isEnabled: (id: string) => boolean;
  /** Optional, and hidden for this account by its own choice or the default. */
  hiddenByChoice: (id: string) => boolean;
  refresh: () => Promise<void>;
  /** A change's answer carries the new list: take it without asking again. */
  accept: (rows: ModuleRow[]) => void;
}

const nothing = async () => {};
/** Outside a provider (one component in a test, a share page): everything shows. */
const EVERYTHING: ModulesValue = {
  modules: [], ready: true, isVisible: () => true, isEnabled: () => true, hiddenByChoice: () => false, refresh: nothing, accept: () => {},
};

/** Exported for tests, which hand a list in without a server. */
export const ModulesContext = createContext<ModulesValue | null>(null);

/** What the page knows from a list of modules; `null`: the list could not be read, so nothing is hidden. */
export function modulesValue(rows: ModuleRow[] | null, rest: Partial<Pick<ModulesValue, 'ready' | 'refresh' | 'accept'>> = {}): ModulesValue {
  if (!rows) return { ...EVERYTHING, ...rest };
  const byId = new Map(rows.map((row) => [row.id, row]));
  return {
    ...EVERYTHING,
    ...rest,
    modules: rows,
    // A module the list leaves out is off: only super administrators are told of those.
    isVisible: (id) => byId.get(id)?.visible ?? false,
    isEnabled: (id) => (byId.get(id)?.state ?? 'off') !== 'off',
    hiddenByChoice: (id) => { const row = byId.get(id); return Boolean(row && row.state === 'optional' && !row.visible); },
  };
}

/** How often an open page looks again; coming back to the tab looks at once. */
const EVERY_MS = 5 * 60 * 1000;
/** A page that keeps calling a disabled module asks for the list this often at most. */
const DISABLED_GAP_MS = 3000;

/**
 * The modules of this server as the signed-in account sees them. Loaded after
 * signing in, again now and then, and at once when any API call is refused
 * because its module is off.
 */
export function ModulesProvider({ children }: { children: React.ReactNode }) {
  // `rows === null`: the list could not be read (an older server, a refused account): nothing is hidden.
  const [rows, setRows] = useState<ModuleRow[] | null>(null);
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(hasSession);
  const [login, setLogin] = useState(0);

  const load = useCallback(async () => {
    if (!hasSession()) return;
    try {
      const res = await apiRequest<{ modules: ModuleRow[] }>('/api/modules');
      // The same list again (most looks find nothing new) is not a change: nothing that reads it draws again.
      if (res.success && Array.isArray(res.data?.modules)) {
        const next = res.data!.modules;
        setRows((prev) => (prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      }
    } catch { /* what was known stays; a login that changed asks again itself */ }
    setReady(true);
  }, []);

  useEffect(() => {
    const changed = () => { setSignedIn(hasSession()); setLogin((n) => n + 1); };
    window.addEventListener('nabiman_auth_changed', changed);
    return () => window.removeEventListener('nabiman_auth_changed', changed);
  }, []);

  const lastAsked = useRef(0);
  useEffect(() => {
    setRows(null);
    setReady(false);
    if (!signedIn) return undefined;
    load();
    let timer = 0;
    const disabled = () => {
      if (timer) return;
      const wait = Math.max(0, lastAsked.current + DISABLED_GAP_MS - Date.now());
      timer = window.setTimeout(() => { timer = 0; lastAsked.current = Date.now(); load(); }, wait);
    };
    window.addEventListener(MODULE_DISABLED_EVENT, disabled);
    const stop = startVisibleInterval(load, EVERY_MS);
    return () => { window.clearTimeout(timer); window.removeEventListener(MODULE_DISABLED_EVENT, disabled); stop(); };
  }, [signedIn, login, load]);

  const value = useMemo(() => modulesValue(rows, { ready, refresh: load, accept: setRows }), [rows, ready, load]);

  return <ModulesContext.Provider value={value}>{children}</ModulesContext.Provider>;
}

export function useModules(): ModulesValue {
  return useContext(ModulesContext) ?? EVERYTHING;
}

/** Whether this account should see one module. */
export function useModuleVisible(id: string): boolean {
  return useModules().isVisible(id);
}
