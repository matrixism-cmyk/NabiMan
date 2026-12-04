import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApi } from '../../shared/api/useApi';
import { useModules } from '../../shared/modules';
import { RemoteServer } from './remoteTypes';
import { useT } from '../../shared/i18n';
import TerminalView, { TerminalStatus, TerminalViewHandle } from '../terminal/TerminalView';
import { useSessionTerminalSettings } from '../terminal/sessionSettings';
import { useTerminalWindows } from '../terminal/TerminalWindows';
import { useSessionEnd } from './useSessionEnd';
import { paneEnded, pruneSessionZooms, startFresh } from '../terminal/terminalStorage';
import TerminalSettingsModal from '../terminal/TerminalSettingsModal';
import ShareDialog from '../terminal/ShareDialog';
import MobileKeyBar from '../terminal/MobileKeyBar';
import ServerForm from './ServerForm';
import type { SessionInfo } from './SessionsView';
import TargetSessionsView from './TargetSessionsView';
import { installPanelZoom } from './panelZoom';
import TargetRail from './TargetRail';
import AdhocConnect from './AdhocConnect';
import ConnectCard from './ConnectCard';
import type { VmConsole } from './vncApi';
import TerminalWithFiles, { filesScope } from './TerminalWithFiles';
import WorkspaceActions from './WorkspaceActions';
import { useCompact, useFullScreenPane, useMobilePane } from './useCompact';
import WorkspaceTabs, { viewFor } from './WorkspaceTabs';
import { hasTerminal } from './protocols';
import { useTargetActions } from './useTargetActions';
import { useSessionOpeners } from './useSessionOpeners';
import { adhocKey, AdhocTarget, describeTarget } from './workspaceTarget';
import WorkspaceTitle from './WorkspaceTitle';
import ConsoleViews, { ConsoleViewsHandle } from './views/ConsoleViews';
import OverviewViews from './views/OverviewViews';
import { SerialKeeper } from './views/SerialViews';
import ServerViews from './views/ServerViews';
import {
  OverviewView, readPaneState, readSelection, rememberPaneState, rememberSelection, Selection, ServerView, useSelectionRequests,
  sessionLabel,
} from './workspaceState';
import { useMember } from './member';
import './remote-workspace.css';
/**
 * One place for everything remote: the list of things you can connect to on
 * the left, and whatever you are doing with the selected one on the right.
 *
 * A phone shows one half at a time, like an app: the list, then the work
 * full screen with a way back, a key bar under the terminal, and the file
 * panel over it on demand.
 */
installPanelZoom();

export default function RemoteWorkspace() {
  const { t } = useT();
  const member = useMember();
  // A module that is off or hidden shows nothing here and is asked nothing.
  const modules = useModules();
  const consoleOn = modules.isVisible('console');
  const { data: consoles, refetch: refetchConsoles } = useApi<VmConsole[]>(consoleOn ? '/api/remote/consoles' : '');
  const { data: me } = useApi<{ role: string }>('/api/users/me');
  const canManageConsoles = me?.role === 'admin';
  const serialOn = canManageConsoles && modules.isVisible('serial');
  const { openTerminal } = useTerminalWindows();
  const viewRef = useRef<TerminalViewHandle>(null);
  const consoleViews = useRef<ConsoleViewsHandle>(null);
  const { data: serverData, refetch: refetchServers } = useApi<RemoteServer[]>('/api/remote-servers', 30000);
  const { data: sessionData, refetch: refetchSessions } = useApi<SessionInfo[]>('/api/terminal/sessions', 10000);
  const servers = useMemo(() => serverData || [], [serverData]);
  const sessions = useMemo(() => sessionData || [], [sessionData]);
  const [restored] = useState(readPaneState);
  const [selection, setSelection] = useState<Selection>(readSelection);
  const [chosenView, setServerView] = useState<ServerView>(restored.view);
  const [overviewChosen, setOverviewView] = useState<OverviewView>('summary');
  // A tab whose module went away falls back to the summary.
  const overviewView: OverviewView = (overviewChosen === 'recordings' && !modules.isVisible('recording')) || (overviewChosen === 'serial' && !serialOn) ? 'summary' : overviewChosen;
  const [manualPassword, setManualPassword] = useState(false);
  const [joinSessionId, setJoinSessionId] = useState<string | undefined>(restored.join);
  const [connected, setConnected] = useState<Set<string>>(() => new Set(restored.connected));
  // The session each mounted pane is attached to, by pane key.
  const [paneSessions, setPaneSessions] = useState<Record<string, string>>({});
  const [termStatus, setTermStatus] = useState<TerminalStatus>('connecting');
  const [showSettings, setShowSettings] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [showClaudeStart, setShowClaudeStart] = useState(false);
  const [shareTarget, setShareTarget] = useState('');
  const [shareFiles, setShareFiles] = useState(false);
  const [filter, setFilter] = useState('');
  const [checkError, setCheckError] = useState('');
  const [adhocTarget, setAdhocTarget] = useState<AdhocTarget | null>(null);
  const compact = useCompact();
  const { pane, showWork, showList } = useMobilePane(compact, selection.kind !== 'overview');
  const [filesOpen, setFilesOpen] = useState(false);
  useFullScreenPane(pane === 'work');
  useEffect(() => {
    rememberSelection(selection);
    rememberPaneState({ view: chosenView, connected: Array.from(connected), join: joinSessionId });
  }, [selection, chosenView, connected, joinSessionId]);
  // Each session remembers the size it was zoomed to; drop the sizes of
  // sessions that have since ended.
  useEffect(() => {
    if (sessionData) pruneSessionZooms(sessions.filter(s => s.alive).map(s => s.id));
  }, [sessionData, sessions]);
  const selectedServer = selection.kind === 'server' ? servers.find(s => s.id === selection.id) : undefined;
  // A files-only server has no sessions or terminal to open on.
  const serverView = viewFor(selectedServer, chosenView, member);
  // Opening a session list (the fleet's or a target's), or starting a new
  // shell, should show the current state, not whatever the last poll caught.
  useEffect(() => {
    if (selection.kind === 'overview' ? overviewView === 'sessions'
      : (selection.kind === 'server' || selection.kind === 'local') && serverView === 'sessions') refetchSessions();
  }, [selection, overviewView, serverView, refetchSessions]);
  // Nothing selected that is gone (a deleted server) or not a member's to have.
  useEffect(() => {
    if ((selection.kind === 'server' && servers.length > 0 && !selectedServer)
      || (member && selection.kind === 'local')
      || (!consoleOn && (selection.kind === 'console' || selection.kind === 'console-form'))) {
      setSelection({ kind: 'overview' });
    }
  }, [selection, servers, selectedServer, member, consoleOn]);
  // A target opens on the sessions already running there, not on a terminal.
  const select = useCallback((next: Selection, view: ServerView = 'sessions') => {
    setSelection(next);
    setServerView(view);
    setManualPassword(false);
    setJoinSessionId(undefined);
  }, []);
  useSelectionRequests(select, showWork);
  const { label, terminalTarget, storageKey, headTitle, headSub } = describeTarget({
    selection, server: selectedServer, adhoc: adhocTarget, manualPassword, joinSessionId, t });
  const targetSessions = useMemo(() => (label ? sessions.filter(s => s.label === label) : []), [sessions, label]);
  const liveCount = targetSessions.filter(s => s.alive).length;
  // Selecting a target never dials on its own, not even into a running
  // session: it shows the sessions, and waits for "참여" or "접속".
  const attached = Boolean(terminalTarget)
    && (Boolean(joinSessionId) || connected.has(storageKey));
  const connect = (skipSaved = false) => {
    setManualPassword(skipSaved);
    const key = selection.kind === 'server' ? `ws_srv_${selection.id}${skipSaved ? '_manual' : ''}` : storageKey;
    if (paneEnded(key)) startFresh(key); // asked for: a new shell where the last one ended
    setConnected(prev => new Set(prev).add(key));
    setServerView('terminal');
  };
  const { connectTo, runRailAction, checkAll, checkingAll } = useTargetActions({
    servers, selection, select, joinSessionId, manualPassword, connected, setConnected,
    setServerView, viewRef, openTerminal, refetchSessions, refetchServers, setError: setCheckError,
  });
  const online = servers.filter(s => s.status === 'online').length;
  const countFor = (server: RemoteServer) =>
    sessions.filter(s => s.label === sessionLabel(server) && s.alive).length;
  const localCount = sessions.filter(s => s.label === 'local' && s.alive).length;
  const isServerTarget = selection.kind === 'server' && Boolean(selectedServer);
  /** Targets that open on their session list: a saved server or the local shell. */
  const hasSessionsView = (isServerTarget && Boolean(selectedServer && hasTerminal(selectedServer))) || selection.kind === 'local';
  const showTerminalPane = attached && Boolean(terminalTarget);
  // "This pane" is the pane mounted for this target, even kept behind the list.
  const currentSessionId = showTerminalPane ? paneSessions[storageKey] || '' : '';
  useEffect(() => { if (currentSessionId) refetchSessions(); }, [currentSessionId, refetchSessions]);
  const { detach, attachSession, popOutSession } = useSessionOpeners({
    servers, selection, selectedServer, terminalTarget, currentSessionId,
    select, setSelection, setServerView, setManualPassword, setJoinSessionId, openTerminal,
  });
  const settings = useSessionTerminalSettings(currentSessionId || undefined);
  const terminalVisible = (hasSessionsView && serverView === 'terminal')
    || (selection.kind === 'adhoc' && Boolean(adhocTarget));
  const sessionEnd = useSessionEnd({ visible: showTerminalPane && terminalVisible, status: termStatus, setStatus: setTermStatus, storageKey,
    sessionId: currentSessionId, sessions, setConnected, setJoinSessionId, refetchSessions,
    showSessions: () => (selection.kind === 'adhoc' ? select({ kind: 'overview' }) : setServerView('sessions')) });
  return (
    <div className={`rw ${compact ? `rw-compact rw-pane-${pane}` : ''}`}>
      <TargetRail
        compact={compact}
        servers={servers}
        selection={selection}
        online={online}
        filter={filter}
        checkingAll={checkingAll}
        localSessions={localCount}
        consoles={(consoleOn && consoles) || []}
        canManageConsoles={canManageConsoles}
        canAddConsole={consoleOn && (me?.role === 'admin' || me?.role === 'remote')}
        onAddConsole={() => select({ kind: 'console-form', edit: null })}
        onConsoleAction={(c, action) => { void consoleViews.current?.act(c, action); }}
        sessionsFor={countFor}
        onSelect={(next) => { select(next); showWork(); }}
        onAction={(target, action) => {
          runRailAction(target, action);
          if (action !== 'check' && action !== 'delete' && action !== 'window') showWork();
        }}
        onFilter={setFilter}
        onCheckAll={checkAll}
      />
      <section className="rw-work">
        <header className="rw-head">
          <WorkspaceTitle title={headTitle} sub={headSub} server={selectedServer} onBack={compact ? showList : undefined} />
          <WorkspaceTabs selection={selection} server={selectedServer} overviewView={overviewView}
            onOverviewView={setOverviewView} serverView={serverView} onServerView={setServerView}
            allSessions={sessions.length} liveCount={liveCount} serial={serialOn} />
          {/* A VM console carries its own bar (settings, share, …), so the
              header's actions — just a lone ⚙ there — are left off for it. */}
          {selection.kind !== 'console' && selection.kind !== 'console-form' && (
            <WorkspaceActions compact={compact} viewRef={viewRef}
              terminal={showTerminalPane && terminalVisible ? {
                status: termStatus, sessionId: currentSessionId,
                sessionName: sessions.find(s => s.id === currentSessionId)?.title || '',
              } : null}
              onRenamed={refetchSessions} onNewSession={() => viewRef.current?.newSession()} onDetach={detach} onEndSession={sessionEnd.end}
              onShareSession={() => { setShareTarget(currentSessionId); setShowShare(true); }}
              onShareFiles={serverView === 'files' && selectedServer ? () => setShareFiles(true) : undefined}
              onSettings={() => setShowSettings(true)}
              serialDevices={serialOn && sessions.find(s => s.id === currentSessionId)?.label === 'local'}
              files={compact && showTerminalPane && terminalVisible && filesScope(terminalTarget)
                ? { open: filesOpen, toggle: () => setFilesOpen(o => !o) } : undefined} />
          )}
        </header>
        {checkError && <div role="alert" className="message">{checkError}</div>}
        <div className="rw-body">
          {/* The terminal stays mounted while other views are open, so switching
              to 상태 and back does not drop the shell. */}
          {showTerminalPane && terminalTarget && (
            <div className={`rw-view rw-view-terminal ${terminalVisible ? '' : 'rw-view-hidden'}`}>
              <TerminalWithFiles target={terminalTarget} name={headTitle} onInsert={(text) => viewRef.current?.insertText(text)}
                {...(compact ? { open: filesOpen, onOpenChange: setFilesOpen } : {})}>
                <TerminalView
                  key={storageKey}
                  ref={viewRef}
                  target={terminalTarget}
                  storageKey={storageKey}
                  settings={settings}
                  joinSessionId={joinSessionId}
                  active={terminalVisible}
                  onStatus={setTermStatus}
                  onSessionId={(sid) => setPaneSessions(p => (p[storageKey] === sid ? p : { ...p, [storageKey]: sid }))}
                />
              </TerminalWithFiles>
              {compact && <MobileKeyBar handle={viewRef} disabled={termStatus !== 'connected'} />}
            </div>
          )}
          {!showTerminalPane && terminalVisible && terminalTarget && (
            <ConnectCard title={headTitle} address={headSub} liveCount={liveCount}
              hasPassword={Boolean(selectedServer?.has_password)}
              onConnect={connect} onShowRunning={() => setServerView('sessions')} />
          )}
          {selection.kind === 'overview' && (
            <OverviewViews view={overviewView} sessions={sessions} currentSessionId={currentSessionId}
              onRefresh={refetchSessions} onAttach={attachSession} onPopOut={popOutSession}
              onShare={(session) => { setShareTarget(session.id); setShowShare(true); }}
              claudeStart={showClaudeStart} onClaudeStart={setShowClaudeStart} />
          )}
          {hasSessionsView && serverView === 'sessions' && (
            <TargetSessionsView name={headTitle} sessions={targetSessions} currentSessionId={currentSessionId}
              allSessions={sessions}
              onRefresh={refetchSessions} onAttach={attachSession} onPopOut={popOutSession}
              onShare={(session) => { setShareTarget(session.id); setShowShare(true); }}
              onNewSession={() => connectTo(selection, true)}
              onOpenWindow={() => runRailAction(selection, 'window')} />
          )}
          {selection.kind === 'new' && (
            <div className="rw-view rw-view-scroll">
              <div className="rw-section">
                <div className="rw-section-head"><h3>{t('remote.addRemoteServer')}</h3></div>
                <ServerForm
                  onSaved={async (server) => { await refetchServers(); select({ kind: 'server', id: server.id }, 'settings'); }}
                  onCancel={() => select({ kind: 'overview' })}
                />
                {!member && <p className="text-secondary">{t('remote.noServersKeyHint')}</p>}
              </div>
            </div>
          )}
          {selection.kind === 'adhoc' && !adhocTarget && (
            <AdhocConnect onConnect={(target) => {
              setAdhocTarget(target);
              setConnected(prev => new Set(prev).add(adhocKey(target)));
            }} />
          )}
          {consoleOn && (
            <ConsoleViews ref={consoleViews} selection={selection} consoles={consoles} canManage={canManageConsoles}
              select={select} showWork={showWork} refetch={refetchConsoles} />
          )}
          {isServerTarget && selectedServer && (
            <ServerViews server={selectedServer} view={serverView} onChanged={refetchServers}
              onDeleted={() => { refetchServers(); select({ kind: 'overview' }); }} />
          )}
        </div>
      </section>
      <SerialKeeper enabled={serialOn} sessions={sessionData} />
      {shareFiles && selectedServer && (
        <ShareDialog serverId={selectedServer.id} sessionLabel={`${selectedServer.name} · ${headSub}`} onClose={() => setShareFiles(false)} />
      )}
      {showSettings && <TerminalSettingsModal onClose={() => setShowSettings(false)} sessionId={currentSessionId || undefined} sessionName={headTitle} />}
      {showShare && (shareTarget || currentSessionId) && (
        <ShareDialog
          sessionId={shareTarget || currentSessionId}
          sessionLabel={sessions.find(s => s.id === (shareTarget || currentSessionId))?.title
            || `${headTitle} · ${headSub}`}
          onClose={() => { setShowShare(false); setShareTarget(''); }}
        />
      )}
    </div>
  );
}
