/** One module as `GET /api/modules` lists it for the signed-in account (backend/src/modules/http.rs). */
export type ModuleState = 'off' | 'on' | 'optional';
export type ModuleStatus = 'off' | 'addon_missing' | 'needs_setup' | 'running';

export interface ModuleReason { code: string; detail: string }

export interface ModuleRow {
  id: string;
  /** The name's translation key (`module.mec`). */
  name: string;
  state: ModuleState;
  /** For `optional`: what an account that has not chosen gets. */
  default_on: boolean;
  /** This account's own choice, while the module is optional. */
  mine: boolean | null;
  /** Whether this account should see it: on, or optional and chosen (or on by default). */
  visible: boolean;
  status: ModuleStatus;
  /** Why the status is what it is; super administrators only. */
  reasons?: ModuleReason[];
  includes: { tabs: string[]; addons: string[]; settings?: string[] };
  version: string;
  restart_required: boolean;
  locked: boolean;
  optional_allowed: boolean;
}

export type ModuleId =
  | 'mec' | 'rack' | 'console' | 'preview' | 'voice' | 'recording' | 'serial' | 'claude' | 'public-api' | 'alerts' | 'host';

/**
 * The menu tabs of each module, as the server's table has them
 * (backend/src/modules/registry.rs; a test compares the two). The server
 * leaves a module that is off out of what it tells anyone but a super
 * administrator, so its tabs have to be known here to be hidden.
 */
export const MODULE_TABS: Record<ModuleId, readonly string[]> = {
  mec: [
    'mecNoc', 'mecDashboard', 'mecLive', 'mecHealth', 'mecDiscovery', 'mecTenants', 'mecUsers', 'mecNodes', 'mecGpu',
    'mecFirewall', 'mecIngress', 'mecStorage', 'mecJobs', 'mecAudit', 'mecSettings',
  ],
  rack: ['mecRack'],
  console: [],
  preview: [],
  voice: ['claudeChat', 'claudeSettings'],
  recording: [],
  serial: [],
  claude: [],
  'public-api': [],
  alerts: ['alertrules'],
  host: [
    'processes', 'disks', 'swap', 'network', 'traffic', 'dns', 'mail', 'containers', 'services', 'packages', 'updates',
    'database', 'vhost', 'config', 'firewall', 'ipblock', 'accounts', 'ssl', 'sessions', 'logs', 'cron', 'files',
  ],
};

/** The module a menu tab belongs to; undefined for a tab of the core. */
export function moduleOfTab(tab: string, rows: ModuleRow[] = []): string | undefined {
  const listed = rows.find((row) => row.includes.tabs.includes(tab));
  if (listed) return listed.id;
  return (Object.keys(MODULE_TABS) as ModuleId[]).find((id) => MODULE_TABS[id].includes(tab));
}

/** The translation key of a module's name, also for one the server did not list (off, for an ordinary account). */
export function moduleNameKey(id: string, rows: ModuleRow[] = []): string {
  return rows.find((row) => row.id === id)?.name ?? `module.${id.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())}`;
}

/** Raised by the shared API helper when any call is answered 404 `MODULE_DISABLED`. */
export const MODULE_DISABLED_EVENT = 'nabiman_module_disabled';
/** Asks for the "내 화면" dialog, from wherever a link to it is shown. */
export const MY_VIEW_EVENT = 'nabiman_open_my_view';
