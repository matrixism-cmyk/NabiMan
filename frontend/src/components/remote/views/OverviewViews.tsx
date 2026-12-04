import React from 'react';
import ShareLinksPanel from '../../terminal/ShareLinksPanel';
import MultiServerDashboard from '../MultiServerDashboard';
import RemoteSettingsView from '../RemoteSettingsView';
import RwView from '../RwView';
import SessionsView, { SessionInfo } from '../SessionsView';
import { SshKeyPanel } from '../SshKeyComponents';
import { useMember } from '../member';
import { useModules } from '../../../shared/modules';
import { zoomStyle } from '../panelZoom';
import type { OverviewView } from '../workspaceState';
import ClaudeViews, { ClaudeStartButton } from './ClaudeViews';
import RecordingViews from './RecordingViews';
import SerialViews from './SerialViews';

interface Props {
  view: OverviewView;
  sessions: SessionInfo[];
  currentSessionId: string;
  onRefresh: () => void;
  onAttach: (session: SessionInfo) => void;
  onPopOut: (session: SessionInfo) => void;
  onShare: (session: SessionInfo) => void;
  /** Whether the Claude start dialog is open; the workspace keeps it. */
  claudeStart: boolean;
  onClaudeStart: (open: boolean) => void;
}

/** The fleet overview: one of its tabs at a time. */
export default function OverviewViews({
  view, sessions, currentSessionId, onRefresh, onAttach, onPopOut, onShare, claudeStart, onClaudeStart,
}: Props) {
  const member = useMember();
  // A tab of a module that is off or hidden is not there: neither is its page.
  const modules = useModules();
  const claudeOn = modules.isVisible('claude');
  return (
    <RwView region={`overview:${view}`} resetKey={view} className="rw-view rw-view-scroll" data-zoom-key="sessions" style={zoomStyle('sessions')}>
      {view === 'summary' && <MultiServerDashboard />}
      {view === 'sessions' && (
        <SessionsView sessions={sessions} currentSessionId={currentSessionId}
          onRefresh={onRefresh} onAttach={onAttach} onPopOut={onPopOut} onShare={onShare}
          actions={member || !claudeOn ? undefined : <ClaudeStartButton onClick={() => onClaudeStart(true)} />} />
      )}
      <ClaudeViews open={claudeStart && claudeOn} onClose={() => onClaudeStart(false)} onStarted={onRefresh} />
      {view === 'links' && <ShareLinksPanel />}
      {view === 'keys' && <SshKeyPanel />}
      {modules.isVisible('recording') && <RecordingViews view={view} />}
      {modules.isVisible('serial') && <SerialViews view={view} />}
      {view === 'settings' && <RemoteSettingsView />}
    </RwView>
  );
}
