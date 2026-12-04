import React from 'react';
import FilesView from '../FilesView';
import RwView from '../RwView';
import { ServerExecView, ServerSettingsView, ServerStatusView } from '../ServerDetail';
import type { RemoteServer } from '../remoteTypes';
import type { ServerView } from '../workspaceState';

interface Props {
  server: RemoteServer;
  view: ServerView;
  onChanged: () => void;
  onDeleted: () => void;
}

/**
 * A saved server's own views, other than its sessions and terminal. Each is
 * keyed, so a view that crashed does not hand its error to the next one.
 */
export default function ServerViews({ server, view, onChanged, onDeleted }: Props) {
  if (view === 'files') return <FilesView server={server} />;
  if (view === 'status') {
    return <RwView key="status" region="server:status" resetKey={server.id} className="rw-view rw-view-scroll"><ServerStatusView server={server} /></RwView>;
  }
  if (view === 'exec') {
    return <RwView key="exec" region="server:exec" resetKey={server.id} className="rw-view rw-view-scroll"><ServerExecView server={server} /></RwView>;
  }
  if (view === 'settings') {
    return (
      <RwView key="settings" region="server:settings" resetKey={server.id} className="rw-view rw-view-scroll">
        <ServerSettingsView server={server} onChanged={onChanged} onDeleted={onDeleted} />
      </RwView>
    );
  }
  return null;
}
