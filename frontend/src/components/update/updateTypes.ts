// What GET /api/system/update answers (backend/src/system_update/view.rs).

export interface UpdateBlocker { code: string; detail: string }
export interface UpdateAction { available: boolean; blockers: UpdateBlocker[]; to?: string }
export interface UpdateStageAt { stage: string; at: string }

export interface UpdateRun {
  action: 'update' | 'rollback';
  /** requested, download, verify, backup, switch, restart, health, done, rolled_back, failed */
  stage: string;
  from: string | null;
  to: string | null;
  started_at: string;
  updated_at: string;
  error: string | null;
  running: boolean;
  interrupted: boolean;
  requested_by: string | null;
  /** Where the data snapshot taken before the switch is, when the server says. */
  snapshot?: string | null;
  stages: UpdateStageAt[];
}

export interface UpdateComponent {
  id: string;
  installed: string;
  latest: string | null;
  status: 'update_available' | 'current' | 'unknown';
  restart: string;
  data_format: { installed: number; latest: number | null; changes: boolean };
  notes_ko: string;
  notes_en: string;
  artifact: { file: string; sha256: string; size: number } | null;
}

export interface UpdateCheck { checked_at: string; ok: boolean; outcome: string; message: string }

export interface UpdateStatus {
  current: {
    version: string; commit: string; data_format: number; arch: string;
    /** Not the release of its version: a build deployed by hand, possibly ahead of it. */
    dev_build?: boolean;
    dev_build_reason?: string | null;
    /** The version directory it runs from (`v1.0.2`, `dev-230dc32`). */
    directory?: string | null;
  };
  install: {
    /** `managed`: the packaged layout in directories of the operator's choosing, without systemd. */
    mode: 'packaged' | 'managed' | 'source' | 'dev';
    reason: string;
    run_mode: 'root' | 'service';
    key: { source: string; id: string } | null;
    key_error: string | null;
    docs: string;
    layout?: { lib_dir: string; state_dir: string; conf: string | null } | null;
  };
  check: { enabled: boolean; source: string | null; last: UpdateCheck | null };
  latest: { version: string; released_at: string; min_upgrade_from: string; channel: string; newer: boolean } | null;
  components: UpdateComponent[];
  /** The modules, which ship inside core: updated with it, never on their own. */
  modules?: { id: string; name: string; state: 'off' | 'on' | 'optional'; version: string }[];
  apply: UpdateAction;
  rollback: UpdateAction;
  installed_versions: { version: string; current: boolean; previous: boolean }[];
  progress: UpdateRun | null;
  last_run: UpdateRun | null;
}

export interface UpdateHistoryEntry {
  action: 'update' | 'rollback';
  from: string | null;
  to: string | null;
  result: string;
  started_at: string;
  finished_at: string | null;
  error: string | null;
  actor: string | null;
}

/** The kinds of install that can be updated and rolled back from the page. */
export const updatable = (status: UpdateStatus): boolean => status.install.mode === 'packaged' || status.install.mode === 'managed';

/** The stages a run goes through, in order, before it ends. */
export const UPDATE_STAGES: Record<UpdateRun['action'], string[]> = {
  update: ['download', 'verify', 'backup', 'switch', 'restart', 'health'],
  rollback: ['switch', 'restart', 'health'],
};

export const ENDED = ['done', 'rolled_back', 'failed', 'not_started'];

/** A time as this browser writes it; the text itself when it is not a time. */
export function shownTime(text: string | null | undefined): string {
  if (!text) return '';
  const at = new Date(text);
  return Number.isNaN(at.getTime()) ? text : at.toLocaleString();
}

/** Remembers that the "new version" badge was put away for one version. */
const DISMISSED_KEY = 'nabiman_update_dismissed';
export function dismissedVersion(): string | null {
  try { return localStorage.getItem(DISMISSED_KEY); } catch { return null; }
}
export function dismissVersion(version: string): void {
  try { localStorage.setItem(DISMISSED_KEY, version); } catch { /* private mode: the badge returns on reload */ }
}
