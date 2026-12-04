import React, { useState, useEffect, useMemo } from 'react';
import './App.css';
import './components.css';
import './design.css';
import { TerminalSettingsProvider } from './components/terminal/settings';
import { TerminalWindowsProvider } from './components/terminal/TerminalWindows';
import MfaPanel from './components/MfaPanel';
import LoginScreen from './components/LoginScreen';
import ScopeResourcesPanel from './components/ScopeResourcesPanel';
import { MemberUser } from './components/MembershipEditor';
import PanelOutlet from './components/PanelOutlet';
import ChangePasswordModal from './components/ChangePasswordModal';
import HeaderMenu from './components/HeaderMenu';
import AboutDialog from './components/about/AboutDialog';
import FirstRunGuide from './components/firstrun/FirstRunGuide';
import { takeStep, unavailableSteps, useFirstRun } from './components/firstrun/useFirstRun';
import IdleWarning from './components/IdleWarning';
import LicenseBanner from './components/LicenseBanner';
import UpdateBadge from './components/update/UpdateBadge';
import { useIdleLogout } from './shared/auth/useIdleLogout';
import { useChromeHidden } from './shared/ui/useChromeHidden';
import { useFocusMode } from './shared/ui/useFocusMode';
import RemoteShell, { isStandaloneRemote } from './components/remote/RemoteShell';
import ConsolePopout, { isConsolePopout } from './components/remote/ConsolePopout';
import SerialMonitorPopout, { serialMonitorTarget } from './components/remote/SerialMonitorPopout';
import FileLinkPage from './components/remote/FileLinkPage';
import { openedFileLink } from './components/remote/fileLink';
import { DEFAULT_GRANTS } from './components/remote/member';
import CommandPalette from './components/CommandPalette';
import LanguageSelector from './shared/ui/LanguageSelector';
import { guardedLeave } from './shared/ui/leaveGuard';
import { Tab, Category, CatDef, categories } from './nav';
import { apiPost, clearToken, hasSession, useApi } from './shared/api/useApi';
import { useT } from './i18n';
import { ThemeProvider, ThemeSelector } from './shared/theme';
import { ErrorBoundary } from './shared/ui/ErrorBoundary';
import { injectFeedbackWidget, useBranding } from './shared/branding/branding';

/** Parse the URL hash (#category/tab) into a valid cat/tab pair, or null. */
function parseHash(): { cat: Category; tab: Tab } | null {
  // Anything after "?" belongs to the panel (a preview mode), not to the view.
  const [catKey, tabKey] = window.location.hash.replace(/^#/, '').split('?')[0].split('/');
  // The terminal and the fleet summary now live inside the remote workspace.
  if ((catKey === 'system' && tabKey === 'terminal') || (catKey === 'dashboard' && tabKey === 'multiserver')) {
    return { cat: 'remote', tab: 'remote' };
  }
  if (catKey === 'security' && tabKey === 'usermgmt') return { cat: 'administration', tab: 'usermgmt' };
  const cat = categories.find((c) => c.key === catKey);
  if (!cat) return null;
  const tab = cat.tabs.find((tb) => tb.key === tabKey);
  return { cat: cat.key, tab: tab ? tab.key : cat.tabs[0].key };
}

function App() {
  const { t } = useT();
  const [loggedIn, setLoggedIn] = useState(hasSession);
  const [activeTab, setActiveTab] = useState<Tab>('server');
  const [activeCat, setActiveCat] = useState<Category>('dashboard');
  const [showChangePw, setShowChangePw] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [hiddenTabs, setHiddenTabs] = useState<Set<Tab>>(new Set());
  // Focus mode: edge-to-edge, content-only view (shared with the remote shell).
  const { focusMode, enterFocus, exitFocus } = useFocusMode();
  const [chromeHidden, setChromeHidden] = useChromeHidden();

  // /remote is the remote workspace on its own: no menus, so no view in the hash.
  const [standalone] = useState(isStandaloneRemote);
  // /remote#file/<server>/<path>: a link to one file, kept through signing in.
  const fileLink = useMemo(() => openedFileLink(loggedIn), [loggedIn]);
  // Deep-linking: restore view from the URL hash on load and on back/forward.
  useEffect(() => {
    if (standalone) return undefined;
    const apply = () => {
      const p = parseHash();
      if (p) { setActiveCat(p.cat); setActiveTab(p.tab); }
    };
    apply();
    window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
  }, [standalone]);
  // Keep the URL hash in sync so a refresh or shared link reopens the same view.
  useEffect(() => {
    if (standalone || isStandaloneRemote()) return;
    const next = `#${activeCat}/${activeTab}`;
    if (window.location.hash.split('?')[0] !== next) window.history.replaceState(null, '', next);
  }, [activeCat, activeTab, standalone]);

  // Ctrl/Cmd+K opens the command palette from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowPalette((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const { data: currentUser, refetch: refetchCurrentUser } = useApi<MemberUser>(loggedIn ? '/api/users/me' : '');
  useEffect(() => {
    const changed = () => { refetchCurrentUser(); };
    window.addEventListener('nabiman_mfa_required', changed);
    return () => window.removeEventListener('nabiman_mfa_required', changed);
  }, [refetchCurrentUser]);
  // A remote-only member gets the remote workspace and nothing else, at /remote.
  const member = currentUser?.role === 'remote';
  const scoped = !!currentUser && currentUser.role !== 'admin' && !member && (currentUser.scope_restricted || currentUser.memberships.length > 0);
  const full = loggedIn && currentUser && !scoped && !member;
  const firstRun = useFirstRun(currentUser?.username ?? null, Boolean(full && currentUser?.role === 'admin' && !isStandaloneRemote()));
  const { data: dockerAvailable } = useApi<boolean>(full ? '/api/containers/available' : '');
  const { data: dbAvailable } = useApi<boolean>(full ? '/api/database/available' : '');
  const { data: mailAvailable } = useApi<boolean>(full ? '/api/mail/available' : '');
  const { data: dnsAvailable } = useApi<boolean>(full ? '/api/dns/available' : '');
  // The install's branding: its name, a feedback widget for administrators when one is configured, and whether it has the rack page.
  const branding = useBranding(Boolean(full));
  useEffect(() => {
    if (member && !isStandaloneRemote()) window.history.replaceState(null, '', '/remote');
  }, [member]);
  useEffect(() => {
    const hidden = new Set<Tab>();
    if (dockerAvailable === false) hidden.add('containers');
    if (dbAvailable === false) hidden.add('database');
    if (mailAvailable === false) hidden.add('mail');
    if (dnsAvailable === false) hidden.add('dns');
    if (!branding?.rack) hidden.add('mecRack');
    if (currentUser?.role === 'viewer' || currentUser?.role === 'operator') {
      hidden.add('backup'); hidden.add('systemUpdate');
      hidden.add('audit');
      hidden.add('files');
      hidden.add('config');
      hidden.add('vhost');
      hidden.add('remote');
      hidden.add('claudeChat');
      hidden.add('appSettings');
      hidden.add('claudeSettings');
    }
    if (currentUser?.role === 'operator') {
      for (const tab of ['cron', 'backup', 'packages', 'database', 'usermgmt', 'enterpriseauth', 'accounts'] as Tab[]) {
        hidden.add(tab);
      }
    }
    if (scoped) {
      const allowed = new Set<Tab>(['usermgmt', 'scopeSettings', 'loginSessions', 'mfa', 'remote', 'mecTenants']);
      hidden.clear();
      categories.forEach(c => c.tabs.forEach(tab => { if (!allowed.has(tab.key)) hidden.add(tab.key); }));
    }
    setHiddenTabs(hidden);
  }, [dockerAvailable, dbAvailable, mailAvailable, dnsAvailable, branding?.rack, currentUser, scoped]);

  const visibleCategories = useMemo(() => {
    return categories
      .map(cat => ({ ...cat, labelKey: cat.key === 'administration' && currentUser?.role !== 'admin' ? 'cat.scopeAdministration' : cat.labelKey, tabs: cat.tabs.filter(tab => scoped
        ? ['usermgmt', 'scopeSettings', 'loginSessions', 'mfa', 'remote', 'mecTenants'].includes(tab.key) : !hiddenTabs.has(tab.key)) }))
      .filter(cat => cat.tabs.length > 0);
  }, [hiddenTabs, scoped, currentUser?.role]);

  useEffect(() => {
    if (!loggedIn || !currentUser) return;
    const cat = visibleCategories.find(c => c.key === activeCat);
    if (!cat || !cat.tabs.some(t => t.key === activeTab)) {
      const fallback = visibleCategories[0];
      if (fallback) { setActiveCat(fallback.key); setActiveTab(fallback.tabs[0].key); }
    }
  }, [loggedIn, currentUser, visibleCategories, activeCat, activeTab]);

  const handleLogout = async () => {
    const request = apiPost('/api/auth/logout', {});
    clearToken();
    setLoggedIn(false);
    setShowChangePw(false);
    setShowPalette(false);
    setShowAbout(false);
    exitFocus();
    try { await request; } catch { /* local logout completes even if offline */ }
  };
  const idle = useIdleLogout(Boolean(loggedIn && currentUser), handleLogout);
  useEffect(() => {
    if (currentUser?.role === 'admin' && !scoped) injectFeedbackWidget(branding?.feedback_widget ?? null);
    if (branding?.product_name) document.title = branding.product_name;
  }, [branding, currentUser?.role, scoped]);
  // A page with unsaved work (the rack editor) is asked before another page is shown.
  const handleNavigate = (tab: Tab) => guardedLeave(() => { setActiveCat('mec'); setActiveTab(tab); });
  const navigateTo = (cat: Category, tab: Tab) => guardedLeave(() => { setActiveCat(cat); setActiveTab(tab); });
  const handleCatClick = (cat: CatDef) => guardedLeave(() => {
    setActiveCat(cat.key);
    if (!cat.tabs.some(tb => tb.key === activeTab)) setActiveTab(cat.tabs[0].key);
  });

  if (!loggedIn) return <LoginScreen onLogin={() => setLoggedIn(true)} />;

  if (!currentUser) return <div className="panel loading">{t('app.checkingAccess')}</div>;

  if (currentUser.mfa_blocked) return <main className="app">
    <p role="alert">{t('mfa.policyGate')}</p>
    <MfaPanel />
    <div className="btn-group">
      <button className="btn btn-secondary" onClick={() => refetchCurrentUser()}>{t('mfa.checkPolicy')}</button>
      <button className="btn btn-secondary" onClick={handleLogout}>{t('app.logout')}</button>
    </div>
  </main>;

  // A serial monitor window: it opens no port and asks the server nothing; the
  // tab bridging the board feeds it, so any signed-in account may open one.
  const serialMonitor = serialMonitorTarget();
  if (serialMonitor) return <SerialMonitorPopout sid={serialMonitor.sid} name={serialMonitor.name} />;

  // The file panel asks the server, which decides whether this account may see the file.
  if (fileLink) return <FileLinkPage link={fileLink} />;

  if (isConsolePopout()) {
    return currentUser.role === 'admin'
      ? <ConsolePopout />
      : <div className="panel loading">{t('mfa.policyGate')}</div>;
  }

  if (standalone || member) return (
    <TerminalSettingsProvider key={currentUser.username} enabled={currentUser.role === 'admin' || member}>
    <TerminalWindowsProvider key={currentUser.username} owner={currentUser.username} active={currentUser.role === 'admin' || member}>
      <RemoteShell username={currentUser.username} allowed={(currentUser.role === 'admin' && !scoped) || member}
        member={member} onChangePassword={member ? () => setShowChangePw(true) : undefined} onLogout={handleLogout}
        grants={member ? { ...DEFAULT_GRANTS, ...currentUser.remote_permissions } : null} />
      {showChangePw && <ChangePasswordModal onClose={() => setShowChangePw(false)} />}
      {idle.secondsLeft !== null && <IdleWarning seconds={idle.secondsLeft} onStay={idle.stay} />}
    </TerminalWindowsProvider>
    </TerminalSettingsProvider>
  );

  const currentCat = visibleCategories.find(c => c.key === activeCat) || visibleCategories[0];

  const visibleTab = currentCat.tabs.some(tab => tab.key === activeTab) ? activeTab : currentCat.tabs[0].key;

  return (
    <TerminalSettingsProvider key={currentUser.username} enabled={currentUser.role === 'admin'}>
    <TerminalWindowsProvider key={currentUser.username} owner={currentUser.username} active={currentUser.role === 'admin'}>
    <div className={`app ${focusMode ? 'focus-mode' : ''} ${chromeHidden ? 'chrome-hidden' : ''}`}>
      {chromeHidden && !focusMode && (
        <button type="button" className="chrome-handle" onClick={() => setChromeHidden(false)}
          title={t('app.showChrome')} aria-label={t('app.showChrome')}>▾</button>
      )}
      <header className="app-header">
        <h1><button className="logo-link" onClick={() => navigateTo(scoped ? 'administration' : 'dashboard', scoped ? 'usermgmt' : 'server')}>
          <img src={`${process.env.PUBLIC_URL}/favicon.svg`} alt="" width="32" height="32" />
          {t('app.title')}
        </button></h1>
        {/* The menu, beside the logo; a screen too narrow for both gets it on a row of its own (CSS). */}
        <nav className="cat-nav">
          {visibleCategories.map((cat) => (
            <button
              key={cat.key}
              className={`cat-btn ${activeCat === cat.key ? 'active' : ''}`}
              onClick={() => handleCatClick(cat)}
              aria-current={activeCat === cat.key ? 'page' : undefined}
            >
              {t(cat.labelKey)}
            </button>
          ))}
        </nav>
        <UpdateBadge enabled={Boolean(full && currentUser.role === 'admin')} onOpen={() => navigateTo('system', 'systemUpdate')} />
        <HeaderMenu>
          <ThemeSelector compact />
          <LanguageSelector />
          <button className="btn btn-secondary" title={t('app.commandPalette')} onClick={() => setShowPalette(true)}>⌘K</button>
          <button className="btn btn-secondary" title={t('app.focusMode')} onClick={enterFocus}>⛶</button>
          <button className="btn btn-secondary" onClick={() => setShowChangePw(true)}>{t('app.changePassword')}</button>
          {full && currentUser.role === 'admin' && <button className="btn btn-secondary" onClick={firstRun.show}>{t('app.firstRun')}</button>}
          <button className="btn btn-secondary" onClick={() => setShowAbout(true)}>{t('app.about')}</button>
          <button className="btn btn-secondary logout-btn" onClick={handleLogout}>{t('app.logout')}</button>
        </HeaderMenu>
      </header>
      <LicenseBanner enabled={currentUser.role === 'admin' && !scoped && !hiddenTabs.has('license')}
        onOpen={() => navigateTo('system', 'license')} />
      <div className="app-body">
        {/* Folding the logo and the menu away: a small tab in the gap under the
            menu, where the one that unfolds them (▾, at the top) will be. */}
        {!chromeHidden && !focusMode && (
          <button type="button" className="chrome-fold" onClick={() => setChromeHidden(true)}
            title={t('app.hideChrome')} aria-label={t('app.hideChrome')}>▴</button>
        )}
        {currentCat.tabs.length > 1 && (
          <aside className="sidebar">
            <div className="sidebar-heading">{t(currentCat.labelKey)}</div>
            {currentCat.tabs.map((tab) => (
              <button
                key={tab.key}
                className={`sidebar-btn ${activeTab === tab.key ? 'active' : ''}`}
                onClick={() => guardedLeave(() => setActiveTab(tab.key))}
                aria-current={activeTab === tab.key ? 'page' : undefined}
              >
                {t(tab.labelKey)}
              </button>
            ))}
          </aside>
        )}
        <main className={`main-content ${currentCat.tabs.length <= 1 ? 'full-width' : ''}`}>
          {/* A panel that throws shows why in its place; the menus stay usable. */}
          <ErrorBoundary region={`panel:${visibleTab}`} resetKey={visibleTab}>
          {scoped && (visibleTab === 'remote' || visibleTab === 'mecTenants')
            ? <ScopeResourcesPanel key={visibleTab} kind={visibleTab === 'remote' ? 'server' : 'tenant'} />
            : <PanelOutlet
            activeTab={visibleTab}
            onNavigate={handleNavigate}
            onEnterFocus={enterFocus}
          />}
          </ErrorBoundary>
        </main>
      </div>
      {showChangePw && <ChangePasswordModal onClose={() => setShowChangePw(false)} />}
      {showAbout && <AboutDialog onClose={() => setShowAbout(false)} branding={branding}
        onOpenLicense={hiddenTabs.has('license') || scoped ? undefined : () => navigateTo('system', 'license')} />}
      {firstRun.open && !focusMode && <FirstRunGuide done={firstRun.done} unavailable={unavailableSteps(hiddenTabs)} onDismiss={firstRun.dismiss}
        onStep={(step) => { firstRun.markDone(step); takeStep(step, { changePassword: () => setShowChangePw(true), navigate: navigateTo }); }} />}
      {idle.secondsLeft !== null && <IdleWarning seconds={idle.secondsLeft} onStay={idle.stay} />}
      {showPalette && (
        <CommandPalette
          onClose={() => setShowPalette(false)}
          onSelect={navigateTo}
          hiddenTabs={hiddenTabs}
        />
      )}
      {focusMode && (
        <button className="focus-exit-btn" title={t('app.exitFocus')} onClick={exitFocus}>
          ⛶ {t('app.exitFocus')}
        </button>
      )}
    </div>
    </TerminalWindowsProvider>
    </TerminalSettingsProvider>
  );
}

function AppWithProviders() {
  return (
    <ThemeProvider>
      <App />
    </ThemeProvider>
  );
}

export default AppWithProviders;
