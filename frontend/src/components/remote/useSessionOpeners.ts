import { useT } from '../../shared/i18n';
import type { TerminalTarget } from '../terminal/TerminalView';
import { hasFiles, sessionLabel } from './protocols';
import type { RemoteServer } from './remoteTypes';
import type { SessionInfo } from './SessionsView';
import type { Selection, ServerView } from './workspaceState';

interface Options {
  servers: RemoteServer[];
  selection: Selection;
  selectedServer?: RemoteServer;
  /** The terminal the selection opens, and the session its pane is on. */
  terminalTarget: TerminalTarget | null;
  currentSessionId: string;
  select: (next: Selection, view?: ServerView) => void;
  setSelection: (next: Selection) => void;
  setServerView: (view: ServerView) => void;
  setManualPassword: (manual: boolean) => void;
  setJoinSessionId: (id: string | undefined) => void;
  openTerminal: (target: TerminalTarget, opts?: { title?: string; joinSessionId?: string }) => void;
}

/**
 * The ways a session moves between the pane and a window: a session picked
 * from a list opens in the pane or in a window of its own, and the pane's
 * terminal can be let go into a window.
 */
export function useSessionOpeners({
  servers, selection, selectedServer, terminalTarget, currentSessionId,
  select, setSelection, setServerView, setManualPassword, setJoinSessionId, openTerminal,
}: Options) {
  const { t } = useT();

  const detach = () => {
    if (!terminalTarget) return;
    const title = selection.kind === 'server' && selectedServer ? selectedServer.name
      : selection.kind === 'local' ? t('remote.localShell')
      : `${terminalTarget.user}@${terminalTarget.host}`;
    openTerminal(terminalTarget, { title, joinSessionId: currentSessionId || undefined });
    // The inline pane lets go so the two do not fight over the pane size.
    if (selection.kind === 'server') setServerView('status');
    else select({ kind: 'overview' });
  };

  const attachSession = (session: SessionInfo) => {
    if (session.id === currentSessionId) { setServerView('terminal'); return; } // already open here
    const server = servers.find(s => sessionLabel(s) === session.label);
    if (server) setSelection({ kind: 'server', id: server.id });
    else if (session.label === 'local') setSelection({ kind: 'local' });
    setManualPassword(false);
    setJoinSessionId(session.id);
    setServerView('terminal');
  };

  const popOutSession = (session: SessionInfo) => {
    const server = servers.find(s => sessionLabel(s) === session.label);
    openTerminal(
      server
        ? { kind: 'ssh', host: server.host, port: server.port, user: server.user, serverId: server.id, noFiles: !hasFiles(server) }
        : { kind: session.label === 'local' ? 'local' : 'ssh' },
      { title: server?.name || session.label, joinSessionId: session.id },
    );
  };

  return { detach, attachSession, popOutSession };
}
