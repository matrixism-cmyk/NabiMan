import { useCallback, useEffect, useMemo, useState } from 'react';
import { Category, CatDef, Tab, categories } from '../nav';
import { useApi } from '../shared/api/useApi';
import { useBranding } from '../shared/branding/branding';
import { MODULE_TABS, ModuleId, moduleOfTab, useModules } from '../shared/modules';

/** What a scoped administrator's menu is made of. */
const SCOPED_TABS: Tab[] = ['usermgmt', 'scopeSettings', 'loginSessions', 'mfa', 'remote', 'mecTenants'];
const HOME: { cat: Category; tab: Tab } = { cat: 'dashboard', tab: 'server' };

/** A line over the page about the module of the view that was asked for. */
export type ModuleNotice =
  /** Hidden by this account's own choice: shown anyway, since its address was opened. */
  | { kind: 'hidden'; module: string }
  /** Switched off for the server: the first screen is shown instead. */
  | { kind: 'off'; module: string };

interface Args {
  /** Signed in, the account known, the module list read. */
  ready: boolean;
  role?: string;
  scoped: boolean;
  /** An account with the whole menu (not scoped, not a remote-only member). */
  full: boolean;
  activeCat: Category;
  activeTab: Tab;
  go: (cat: Category, tab: Tab) => void;
}

/**
 * The menu this account gets: every tab, less what its role may not open,
 * what this server has not installed, and the tabs of modules that are off
 * or that the account has hidden. The one place tabs are hidden: the header,
 * the sidebar, the command palette and the first-run checklist all read it.
 */
export function useVisibleNav({ ready, role, scoped, full, activeCat, activeTab, go }: Args) {
  const modules = useModules();
  const host = full && modules.isVisible('host');
  const { data: dockerAvailable } = useApi<boolean>(host ? '/api/containers/available' : '');
  const { data: dbAvailable } = useApi<boolean>(host ? '/api/database/available' : '');
  const { data: mailAvailable } = useApi<boolean>(host ? '/api/mail/available' : '');
  const { data: dnsAvailable } = useApi<boolean>(host ? '/api/dns/available' : '');
  // The install's branding: its name, a feedback widget when one is configured, and whether the rack page is set up.
  const rackRow = modules.modules.find((row) => row.id === 'rack');
  const branding = useBranding(full, rackRow ? `${rackRow.state}:${rackRow.status}` : '');

  // The address that was opened (a link, a bookmark, back/forward), as opposed to a click in the menu.
  const [arrived, setArrived] = useState<Tab | null>(null);
  const arrive = useCallback((tab: Tab) => setArrived(tab), []);
  const owner = moduleOfTab(activeTab, modules.modules);
  // A module this account hid is opened all the same when its address is: until the account leaves it.
  const revealed = arrived && owner && moduleOfTab(arrived, modules.modules) === owner && modules.hiddenByChoice(owner) ? owner : null;
  useEffect(() => {
    if (arrived && moduleOfTab(arrived, modules.modules) !== owner) setArrived(null);
  }, [arrived, owner, modules.modules]);

  const hiddenTabs = useMemo(() => {
    const hidden = new Set<Tab>();
    if (dockerAvailable === false) hidden.add('containers');
    if (dbAvailable === false) hidden.add('database');
    if (mailAvailable === false) hidden.add('mail');
    if (dnsAvailable === false) hidden.add('dns');
    // Whether the rack is set up is not known until the branding is read: until then the rack page stays if it is the one open (a reload).
    if (branding ? !branding.rack : activeTab !== 'mecRack') hidden.add('mecRack');
    if (role !== 'admin') hidden.add('modules');
    if (role === 'viewer' || role === 'operator') {
      for (const tab of ['backup', 'systemUpdate', 'audit', 'files', 'config', 'vhost', 'remote', 'claudeChat', 'appSettings', 'claudeSettings'] as Tab[]) hidden.add(tab);
    }
    if (role === 'operator') {
      for (const tab of ['cron', 'backup', 'packages', 'database', 'usermgmt', 'enterpriseauth', 'accounts'] as Tab[]) hidden.add(tab);
    }
    if (scoped) {
      hidden.clear();
      categories.forEach((c) => c.tabs.forEach((tab) => { if (!SCOPED_TABS.includes(tab.key)) hidden.add(tab.key); }));
    }
    for (const id of Object.keys(MODULE_TABS) as ModuleId[]) {
      if (modules.isVisible(id) || id === revealed) continue;
      const listed = modules.modules.find((row) => row.id === id)?.includes.tabs;
      for (const tab of listed || MODULE_TABS[id]) hidden.add(tab as Tab);
    }
    return hidden;
  }, [dockerAvailable, dbAvailable, mailAvailable, dnsAvailable, branding, activeTab, role, scoped, modules, revealed]);

  const visibleCategories = useMemo<CatDef[]>(() => categories
    .map((cat) => ({ ...cat, tabs: cat.tabs.filter((tab) => !hiddenTabs.has(tab.key)) }))
    .filter((cat) => cat.tabs.length > 0)
    .map((cat) => ({ ...cat, labelKey: labelFor(cat, role) })), [hiddenTabs, role]);

  // The view on show is gone (the role may not have it, its module was switched off): show another.
  const [off, setOff] = useState<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    const cat = visibleCategories.find((c) => c.key === activeCat);
    if (cat && cat.tabs.some((tab) => tab.key === activeTab)) return;
    const gone = moduleOfTab(activeTab, modules.modules);
    const first = visibleCategories[0];
    if (!first) return;
    // A module that went away leads to the first screen; anything else, as before, to the first tab there is.
    const home = gone && visibleCategories.some((c) => c.key === HOME.cat && c.tabs.some((tab) => tab.key === HOME.tab));
    if (gone && !modules.isEnabled(gone)) setOff(gone);
    if (home) go(HOME.cat, HOME.tab); else go(first.key, first.tabs[0].key);
  }, [ready, visibleCategories, activeCat, activeTab, modules, go]);

  const notice: ModuleNotice | null = revealed ? { kind: 'hidden', module: revealed } : off ? { kind: 'off', module: off } : null;
  const dismissNotice = useCallback(() => setOff(null), []);
  return { hiddenTabs, visibleCategories, branding, notice, dismissNotice, arrive };
}

/**
 * The menu's name. The rack lives in the MEC menu; when the MEC module is
 * off or hidden and only the rack is left there, the menu takes the rack's
 * name, so nobody is shown "MEC" over a page that is not MEC. (Its address,
 * `#mec/mecRack`, stays the same either way.)
 */
function labelFor(cat: CatDef, role?: string): string {
  if (cat.key === 'administration' && role !== 'admin') return 'cat.scopeAdministration';
  if (cat.key === 'mec' && cat.tabs.every((tab) => tab.key === 'mecRack')) return 'tab.mecRack';
  return cat.labelKey;
}
