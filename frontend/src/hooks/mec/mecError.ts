import type { TFn } from '../../shared/i18n';

/** Why an outside system gave nothing, as the MEC API reports it. */
export type MecReason = 'not_configured' | 'unreachable' | 'forbidden';

/**
 * A failed MEC request, or one missing part of an answer (`unavailable[]`),
 * in the one shape the pages show. `message` is the technical text for the
 * "details" fold — never a raw response body.
 */
export interface MecIssue {
  message: string;
  /** `rancher` | `axgate` | `harbor` | `kubernetes` | `metrics-server`, when known. */
  system?: string;
  reason?: MecReason;
  /** The API's error code (`UNAVAILABLE`, `FORBIDDEN_UPSTREAM`, …). */
  code?: string;
  /** HTTP status; absent for a part of an answer or a request that never arrived. */
  status?: number;
  /** True for a request that changes something (POST/PUT/PATCH/DELETE). */
  write?: boolean;
}

export class MecApiError extends Error {
  issue: MecIssue;
  constructor(issue: MecIssue) {
    super(issue.message);
    this.name = 'MecApiError';
    this.issue = issue;
  }
}

const REASONS: MecReason[] = ['not_configured', 'unreachable', 'forbidden'];
const text = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** The issue inside an error envelope (`{error: {code, message, details}}`), if `body` is one. */
export function issueFromEnvelope(body: unknown, status?: number): MecIssue | null {
  const error = (body as { error?: unknown } | null)?.error;
  if (!error || typeof error !== 'object') return null;
  const { code, message, details } = error as { code?: unknown; message?: unknown; details?: unknown };
  const d = (details && typeof details === 'object' ? details : {}) as { system?: unknown; reason?: unknown };
  const reason = REASONS.find((r) => r === d.reason);
  return {
    message: text(message) || text(code) || (status ? `HTTP ${status}` : 'error'),
    code: text(code),
    system: text(d.system),
    reason,
    status,
  };
}

/**
 * The issue a failed response carries. A body that is not our envelope (a
 * proxy's HTML page, an empty 502) is reduced to its status: it is never shown.
 */
export function issueFromResponse(status: number, body: string): MecIssue {
  let parsed: unknown = null;
  try { parsed = JSON.parse(body); } catch { /* not JSON: the status says what there is to say */ }
  return issueFromEnvelope(parsed, status) || { message: `HTTP ${status}`, status };
}

/** Anything caught, as an issue. */
export function issueOf(e: unknown): MecIssue {
  if (e instanceof MecApiError) return e.issue;
  const raw = e instanceof Error ? e.message : String(e);
  // Older callers threw the response body itself.
  if (raw.trimStart().startsWith('{')) {
    try {
      const inside = issueFromEnvelope(JSON.parse(raw));
      if (inside) return inside;
    } catch { /* not an envelope after all */ }
  }
  return { message: raw };
}

const SYSTEM_NAMES: Record<string, string> = {
  kubernetes: 'Kubernetes',
  rancher: 'Rancher',
  axgate: 'AXGATE',
  harbor: 'Harbor',
  'metrics-server': 'metrics-server',
};

/** A system's name as the pages write it. */
export function systemName(system?: string): string {
  return (system && SYSTEM_NAMES[system]) || system || '';
}

/** One plain sentence for an issue: what the pages put in a banner. */
export function issueText(issue: MecIssue, t: TFn): string {
  const system = systemName(issue.system);
  if (issue.code === 'MEC_READ_ONLY') return t('mec.err.readOnlyMode');
  if (issue.code === 'FORBIDDEN_UPSTREAM' || issue.reason === 'forbidden') {
    if (issue.write && (!issue.system || issue.system === 'kubernetes')) return t('mec.err.readOnlyCluster');
    if (issue.write && issue.system === 'axgate') return t('mec.readOnly.whyAxgate');
    return t('mec.err.forbidden', { system: system || 'Kubernetes' });
  }
  if (issue.reason === 'not_configured' && system) return t('mec.err.notConfigured', { system });
  if (issue.reason === 'unreachable' && system) return t('mec.err.unreachable', { system });
  return issue.message;
}

/** The sentence for anything caught in a `catch`. */
export function mecErrorText(e: unknown, t: TFn): string {
  return issueText(issueOf(e), t);
}
