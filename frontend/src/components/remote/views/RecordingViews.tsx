import React from 'react';
import RecordingsView from '../RecordingsView';
import type { OverviewView } from '../workspaceState';

/** Session recordings in the workspace: the overview's recordings tab. */
export default function RecordingViews({ view }: { view: OverviewView }) {
  return view === 'recordings' ? <RecordingsView /> : null;
}
