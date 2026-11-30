import React, { RefObject, useState } from 'react';
import { useT } from '../../shared/i18n';
import type { TerminalStatus, TerminalViewHandle } from '../terminal/TerminalView';
import SessionNameEdit from '../terminal/SessionNameEdit';
import ClaudeAddress, { useClaudePeers } from '../terminal/ClaudeAddress';
import AiGuideButton from '../terminal/AiGuideButton';
import AccountDictation from '../terminal/dictation/AccountDictation';
import { useVoiceReply } from '../terminal/dictation/useVoiceReply';
import Modal from '../../shared/ui/Modal';
import { useSharing } from './member';
import SessionDevicesDialog, { useSessionDeviceCount } from './SessionDevicesDialog';

interface Props {
  compact: boolean;
  viewRef: RefObject<TerminalViewHandle | null>;
  /** The terminal on show, if one is. */
  terminal: { status: TerminalStatus; sessionId: string; sessionName: string } | null;
  onRenamed: () => void;
  onNewSession: () => void;
  onDetach: () => void;
  /** Ends the session in the pane for good (asks first). */
  onEndSession?: () => void;
  onShareSession: () => void;
  /** Sharing a files-only server's files, offered in its file view. */
  onShareFiles?: () => void;
  onSettings: () => void;
  /** On a phone, the file panel opens over the terminal from here. */
  files?: { open: boolean; toggle: () => void };
  /** Serial devices can be attached to this terminal's session. */
  serialDevices?: boolean;
}

/**
 * What can be done with the work on show. A wide screen lays the buttons out
 * in the header; a phone keeps the ones used while typing (the microphone,
 * the files) and puts the rest under "⋯", in a sheet with room for a thumb.
 */
export default function WorkspaceActions(props: Props) {
  const { t } = useT();
  const { compact, viewRef, terminal } = props;
  // A member shares only what an administrator granted them.
  const granted = useSharing();
  const sharing = granted.sessions;
  const shareFiles = granted.files ? props.onShareFiles : undefined;
  const [sheet, setSheet] = useState(false);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const deviceCount = useSessionDeviceCount(terminal?.sessionId || undefined);
  const claude = useClaudePeers(terminal?.sessionId || undefined);
  const devicesOn = !!(props.serialDevices && terminal?.sessionId);
  const devicesDialog = devicesOpen && devicesOn && (
    <SessionDevicesDialog sessionId={terminal!.sessionId} sessionName={terminal!.sessionName} onClose={() => setDevicesOpen(false)} />
  );
  const devicesLabel = `🔌 ${t('serial.dev.button')}${deviceCount ? ` ${deviceCount}` : ''}`;
  const statusText = (s: TerminalStatus) => (s === 'connected' ? t('terminal.connected')
    : s === 'reconnecting' ? t('terminal.reconnecting')
    : s === 'ended' ? t('terminal.sessionEnded') : t('terminal.disconnected'));
  // "음성으로 대답해줘": the pane's answer, read aloud once it is over.
  const reply = useVoiceReply(viewRef, terminal?.sessionId || undefined);
  const dictation = terminal && (
    <AccountDictation variant={compact ? 'bar' : 'head'} sessionId={terminal?.sessionId || undefined} reply={reply}
      onText={(text) => viewRef.current?.insertText(text)} onKeys={(keys) => viewRef.current?.sendKeys(keys)} />
  );

  if (!compact) {
    return (
      <div className="rw-head-actions">
        {shareFiles && (
          <button className="btn btn-secondary btn-sm" onClick={shareFiles}>🔗 {t('share.filesButton')}</button>
        )}
        {terminal && (
          <>
            <span className={`status-badge ${terminal.status === 'connected' ? 'up' : 'down'}`}>{statusText(terminal.status)}</span>
            {dictation}
            <button className="btn btn-secondary btn-sm" onClick={() => viewRef.current?.reconnect()} title={t('terminal.reconnectHint')}>↻ {t('terminal.reconnect')}</button>
            <button className="btn btn-secondary btn-sm" disabled={terminal.status !== 'connected'}
              onClick={() => viewRef.current?.redraw()} title={t('terminal.redraw')} aria-label={t('terminal.redraw')}>🖵</button>
            <button className="btn btn-secondary btn-sm" onClick={props.onNewSession}>{t('terminal.newSession')}</button>
            <button className="btn btn-secondary btn-sm" onClick={props.onDetach} title={t('remote.detachHint')}>⧉ {t('remote.detach')}</button>
            {terminal.sessionId && (<>
              <SessionNameEdit sessionId={terminal.sessionId} onRenamed={props.onRenamed} name={terminal.sessionName} />
              <ClaudeAddress peers={claude} />
              <AiGuideButton variant="head" sessionId={terminal.sessionId} handle={viewRef} connected={terminal.status === 'connected'} />
              {sharing && (
                <button className="btn btn-secondary btn-sm" onClick={props.onShareSession} title={t('share.hint')}>
                  🔗 {t('share.button')}
                </button>
              )}
              {devicesOn && (
                <button className="btn btn-secondary btn-sm" onClick={() => setDevicesOpen(true)}>{devicesLabel}</button>
              )}
              {props.onEndSession && (
                <button className="btn btn-danger btn-sm" onClick={props.onEndSession} title={t('terminal.endSessionHint')}>⏻ {t('terminal.endSession')}</button>
              )}
            </>)}
          </>
        )}
        <button className="btn btn-secondary btn-sm" onClick={props.onSettings} title={t('terminal.settings')}>⚙</button>
        {devicesDialog}
      </div>
    );
  }

  const run = (action?: () => void) => () => { setSheet(false); action?.(); };
  return (
    <div className="rw-head-actions">
      {terminal && (
        <span className={`rw-status-dot ${terminal.status === 'connected' ? 'is-up' : 'is-down'}`}
          role="img" aria-label={statusText(terminal.status)} title={statusText(terminal.status)} />
      )}
      {dictation}
      {terminal?.sessionId && (
        <AiGuideButton variant="icon" sessionId={terminal.sessionId} handle={viewRef} connected={terminal.status === 'connected'} />
      )}
      {props.files && (
        <button type="button" className={`rw-icon-btn ${props.files.open ? 'is-on' : ''}`} aria-pressed={props.files.open}
          aria-label={t('sftp.show')} title={t('sftp.show')} onClick={props.files.toggle}>📁</button>
      )}
      <button type="button" className="rw-icon-btn" aria-label={t('remote.moreActions')} aria-haspopup="dialog"
        onClick={() => setSheet(true)}>⋯</button>
      {sheet && (
        <Modal onClose={() => setSheet(false)} className="rw-sheet" title={t('remote.moreActions')}>
          <div className="rw-sheet-list">
            {terminal && (
              <>
                <p className="rw-sheet-status">{statusText(terminal.status)}</p>
                {terminal.sessionId && (
                  <div className="rw-sheet-name">
                    <SessionNameEdit sessionId={terminal.sessionId} onRenamed={props.onRenamed} name={terminal.sessionName} />
                  </div>
                )}
                <ClaudeAddress variant="card" peers={claude} />
                <button type="button" className="rw-sheet-item" onClick={run(() => viewRef.current?.reconnect())}>↻ {t('terminal.reconnect')}</button>
                <button type="button" className="rw-sheet-item" onClick={run(() => viewRef.current?.redraw())}>🖵 {t('terminal.redraw')}</button>
                <button type="button" className="rw-sheet-item" onClick={run(props.onNewSession)}>＋ {t('terminal.newSession')}</button>
                {terminal.sessionId && sharing && (
                  <button type="button" className="rw-sheet-item" onClick={run(props.onShareSession)}>🔗 {t('share.button')}</button>
                )}
                {devicesOn && (
                  <button type="button" className="rw-sheet-item" onClick={run(() => setDevicesOpen(true))}>{devicesLabel}</button>
                )}
                {terminal.sessionId && props.onEndSession && (
                  <button type="button" className="rw-sheet-item is-danger" onClick={run(props.onEndSession)}>⏻ {t('terminal.endSession')}</button>
                )}
              </>
            )}
            {shareFiles && (
              <button type="button" className="rw-sheet-item" onClick={run(shareFiles)}>🔗 {t('share.filesButton')}</button>
            )}
            <button type="button" className="rw-sheet-item" onClick={run(props.onSettings)}>⚙ {t('terminal.settings')}</button>
            <button type="button" className="rw-sheet-item is-cancel" onClick={run()}>{t('common.close')}</button>
          </div>
        </Modal>
      )}
      {devicesDialog}
    </div>
  );
}
