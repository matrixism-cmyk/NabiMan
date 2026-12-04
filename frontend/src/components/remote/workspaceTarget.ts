import type { TerminalTarget } from '../terminal/TerminalView';
import { addressOf, hasFiles, hasTerminal, sessionLabel } from './protocols';
import type { RemoteServer } from './remoteTypes';
import type { Selection } from './workspaceState';

/** A one-off target typed into "빠른 접속". */
export interface AdhocTarget { host: string; port: number; user: string; proto: 'ssh' | 'telnet' }

interface Options {
  selection: Selection;
  /** The selected server, when a server is selected and still exists. */
  server?: RemoteServer;
  adhoc: AdhocTarget | null;
  manualPassword: boolean;
  joinSessionId?: string;
  t: (key: string) => string;
}

/**
 * What the selection means for the work area: the tmux label its sessions
 * carry, the terminal it would open, the pane that terminal lives in, and
 * the words in the header.
 */
export function describeTarget({ selection, server, adhoc, manualPassword, joinSessionId, t }: Options) {
  const label = selection.kind === 'local' ? 'local'
    : selection.kind === 'server' && server ? sessionLabel(server)
    : selection.kind === 'adhoc' && adhoc ? `${adhoc.proto}:${adhoc.user}@${adhoc.host}:${adhoc.port}`
    : null;
  const terminalTarget: TerminalTarget | null =
    selection.kind === 'local' ? { kind: 'local' }
    : selection.kind === 'server' && server && hasTerminal(server)
      ? { kind: 'ssh', host: server.host, port: server.port, user: server.user,
          serverId: server.id, skipSavedPassword: manualPassword, noFiles: !hasFiles(server) }
    : selection.kind === 'adhoc' && adhoc
      ? { kind: 'ssh', host: adhoc.host, port: adhoc.port, user: adhoc.user, telnet: adhoc.proto === 'telnet' }
    : null;
  const storageKey = joinSessionId ? `ws_join_${joinSessionId}`
    : selection.kind === 'local' ? 'ws_local'
    : selection.kind === 'server' ? `ws_srv_${selection.id}${manualPassword ? '_manual' : ''}`
    : selection.kind === 'adhoc' && adhoc ? adhocKey(adhoc)
    : '';
  const headTitle = selection.kind === 'overview' ? t('remote.title')
    : selection.kind === 'new' ? t('remote.addRemoteServer')
    : selection.kind === 'local' ? t('remote.localShell')
    : selection.kind === 'adhoc' ? t('remote.adhoc')
    : server?.name || '';
  const headSub = selection.kind === 'server' && server
    ? addressOf(server)
    : selection.kind === 'adhoc' && adhoc
      ? `${adhoc.user}@${adhoc.host}:${adhoc.port}`
      : selection.kind === 'local' ? t('remote.localShellHint')
      : '';
  return { label, terminalTarget, storageKey, headTitle, headSub };
}

/** The pane a one-off target's terminal lives in. */
export function adhocKey(target: AdhocTarget): string {
  return `ws_adhoc_${target.proto}_${target.user}@${target.host}:${target.port}`;
}
