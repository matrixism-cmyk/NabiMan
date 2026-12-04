import React from 'react';
import { useT } from '../../../shared/i18n';
import SerialView from '../SerialView';
import { useSerialWorkspace } from '../useSerialWorkspace';
import type { OverviewView } from '../workspaceState';

/** The serial bridge in the workspace: the overview's serial tab. */
export default function SerialViews({ view }: { view: OverviewView }) {
  return view === 'serial' ? <SerialView /> : null;
}

/**
 * The part of the serial bridge that goes on whatever is selected: remembered
 * devices are bridged again when the workspace opens, and session devices
 * follow their sessions. Shows nothing.
 */
export function SerialKeeper({ enabled, sessions }: {
  enabled: boolean;
  sessions: Parameters<typeof useSerialWorkspace>[2];
}) {
  const { t } = useT();
  useSerialWorkspace(enabled, t, sessions);
  return null;
}
