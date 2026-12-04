import React from 'react';
import { useT } from '../../../shared/i18n';
import { useTerminalWindows } from '../../terminal/TerminalWindows';
import ClaudeStartDialog from '../ClaudeStartDialog';

interface Props {
  /** "＋ Claude 세션" was asked for. */
  open: boolean;
  onClose: () => void;
  /** A session was started: the lists should catch up with it. */
  onStarted: () => void;
}

/** Claude sessions in the workspace: the dialog that starts one in a window. */
export default function ClaudeViews({ open, onClose, onStarted }: Props) {
  const { t } = useT();
  const { openTerminal } = useTerminalWindows();
  if (!open) return null;
  return (
    <ClaudeStartDialog onClose={onClose} onStart={(start) => {
      onClose();
      openTerminal({ kind: 'local', start }, { title: start.title || t('remote.localShell') });
      window.setTimeout(onStarted, 1500);
    }} />
  );
}

/** The button over the session list that opens the dialog. */
export function ClaudeStartButton({ onClick }: { onClick: () => void }) {
  const { t } = useT();
  return (
    <button type="button" className="btn btn-secondary btn-sm" onClick={onClick} title={t('claudeStart.buttonHint')}>
      {t('claudeStart.button')}
    </button>
  );
}
