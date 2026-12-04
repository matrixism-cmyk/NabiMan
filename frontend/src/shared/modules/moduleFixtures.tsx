import React from 'react';
import { ModulesContext, modulesValue } from './ModulesProvider';
import { MODULE_TABS, ModuleId, ModuleRow, ModuleState } from './moduleTypes';

// For tests: a module list without a server. Not used by the app itself.

const NAMES: Record<ModuleId, string> = {
  mec: 'module.mec', rack: 'module.rack', console: 'module.console', preview: 'module.preview', voice: 'module.voice',
  recording: 'module.recording', serial: 'module.serial', claude: 'module.claude', 'public-api': 'module.publicApi',
  alerts: 'module.alerts', host: 'module.host',
};
const ON_OFF_ONLY: ModuleId[] = ['public-api', 'recording', 'host'];

/** One row as the server would list it: `mine` is the account's own choice while the module is optional. */
export function moduleRow(id: ModuleId, state: ModuleState = 'on', more: Partial<ModuleRow> = {}): ModuleRow {
  const defaultOn = more.default_on ?? true;
  const mine = state === 'optional' ? more.mine ?? null : null;
  return {
    id, name: NAMES[id], state, default_on: defaultOn, mine,
    visible: state === 'on' || (state === 'optional' && (mine ?? defaultOn)),
    status: state === 'off' ? 'off' : 'running', reasons: [],
    includes: { tabs: [...MODULE_TABS[id]], addons: [], settings: [] },
    version: 'core', restart_required: false, locked: false, optional_allowed: !ON_OFF_ONLY.includes(id),
    ...more,
  };
}

/** Every module, on, except as `states` says; `mine` gives the account's choices. */
export function moduleRows(states: Partial<Record<ModuleId, ModuleState>> = {}, mine: Partial<Record<ModuleId, boolean>> = {}): ModuleRow[] {
  return (Object.keys(MODULE_TABS) as ModuleId[]).map((id) => moduleRow(id, states[id] ?? 'on', { mine: mine[id] ?? null }));
}

/** What an ordinary account is told: the modules that are off are left out, and no reasons. */
export function asMember(rows: ModuleRow[]): ModuleRow[] {
  return rows.filter((row) => row.state !== 'off').map(({ reasons, ...row }) => { void reasons; return row; });
}

/** Stands in for the provider with a fixed list. */
export function StaticModules({ rows, children, accept, refresh }: {
  rows: ModuleRow[]; children: React.ReactNode; accept?: (rows: ModuleRow[]) => void; refresh?: () => Promise<void>;
}) {
  return <ModulesContext.Provider value={modulesValue(rows, { ready: true, ...(accept ? { accept } : {}), ...(refresh ? { refresh } : {}) })}>{children}</ModulesContext.Provider>;
}
