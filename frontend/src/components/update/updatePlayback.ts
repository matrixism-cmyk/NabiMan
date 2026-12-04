import { useEffect, useRef, useState } from 'react';
import { UPDATE_STAGES, UpdateRun } from './updateTypes';

/** A stage stays on screen at least this long, however fast the real update went. */
export const MIN_DWELL_MS = 900;
/** "Preparing" is not a stage of the update: it only needs to be seen. */
export const PREPARE_DWELL_MS = 400;

export type ShowEnd = 'done' | 'rolled_back' | 'failed';

export interface Truth {
  /** The stages of this kind of run, in order. */
  order: string[];
  /** The furthest stage the real run is known to have reached: -1 before the first. */
  reached: number;
  /** How it ended, once it has. */
  end: ShowEnd | null;
}

/**
 * What is really known about a run. `away`: the server has stopped answering,
 * which during an update means it is restarting — unless it is known to be
 * further along already.
 */
export function truthOf(run: UpdateRun, away: boolean): Truth {
  const order = UPDATE_STAGES[run.action];
  const end: ShowEnd | null = run.stage === 'done' || run.stage === 'rolled_back' ? run.stage
    : run.stage === 'failed' || run.stage === 'not_started' || run.interrupted ? 'failed' : null;
  let reached = order.indexOf(run.stage);
  for (const seen of run.stages) reached = Math.max(reached, order.indexOf(seen.stage));
  if (end === 'done') reached = order.length - 1;
  if (!end && away) reached = Math.max(reached, order.indexOf('restart'));
  return { order, reached, end };
}

export interface Playback {
  order: string[];
  /** The stage on screen now: -1 while preparing. Never past `reached`. */
  shown: number;
  /** The end, once every stage up to it has had its time on screen. */
  end: ShowEnd | null;
}

/**
 * Plays a run's stages in order, each for at least MIN_DWELL_MS, and never
 * ahead of the real run. A view opened on a run that is already under way (or
 * over) starts where that run is; after that it only moves forward, one stage
 * at a time, so an update that finished in a blink is still seen stage by stage.
 */
export function useStagePlayback(run: UpdateRun, away: boolean): Playback {
  const truth = truthOf(run, away);
  const [shown, setShown] = useState(truth.reached);
  const [ended, setEnded] = useState(truth.end !== null);
  const since = useRef(Date.now());
  const { reached, end } = truth;

  useEffect(() => {
    if (ended) return undefined;
    const behind = shown < reached;
    if (!behind && !end) return undefined;
    const dwell = shown < 0 ? PREPARE_DWELL_MS : MIN_DWELL_MS;
    const wait = Math.max(0, dwell - (Date.now() - since.current));
    const timer = window.setTimeout(() => {
      since.current = Date.now();
      if (behind) setShown((at) => at + 1); else setEnded(true);
    }, wait);
    return () => window.clearTimeout(timer);
  }, [shown, reached, end, ended]);

  // The server may answer with an earlier stage after a blip: the view does not go back.
  return { order: truth.order, shown: Math.min(Math.max(shown, -1), truth.order.length - 1), end: ended ? end : null };
}

function seconds(from: string, to: string): number | null {
  const a = Date.parse(from), b = Date.parse(to);
  return Number.isNaN(a) || Number.isNaN(b) || b < a ? null : (b - a) / 1000;
}

/** How long each finished stage really took, from the updater's own record: stage → seconds. */
export function stageSeconds(run: UpdateRun): Record<string, number> {
  const out: Record<string, number> = {};
  run.stages.forEach((entry, i) => {
    const next = run.stages[i + 1];
    const took = next ? seconds(entry.at, next.at) : null;
    if (took !== null) out[entry.stage] = took;
  });
  return out;
}

/** The whole run, start to end, in seconds. */
export function totalSeconds(run: UpdateRun): number | null {
  return seconds(run.started_at, run.updated_at);
}

/** Seconds as the screen says them: translation key and its values. */
export function spokenSeconds(value: number): { key: string; vars: Record<string, string | number> } {
  if (value < 1) return { key: 'update.show.under1s', vars: {} };
  if (value >= 60) return { key: 'update.show.minutes', vars: { m: Math.floor(value / 60), s: Math.round(value % 60) } };
  return { key: 'update.show.seconds', vars: { n: Number.isInteger(value) ? value : value.toFixed(1) } };
}

/** The updater's error as plain words: a JSON answer is reduced to its message. */
export function plainError(text: string | null): string {
  const raw = (text ?? '').trim();
  if (!/^[[{]/.test(raw)) return raw;
  try {
    const parsed: unknown = JSON.parse(raw);
    const words = (value: unknown): string[] => (typeof value === 'string' ? [value]
      : Array.isArray(value) ? value.flatMap(words)
        : value && typeof value === 'object' ? ['message', 'error', 'detail', 'reason'].flatMap((k) => words((value as Record<string, unknown>)[k])) : []);
    return words(parsed).join(' · ');
  } catch { return raw; }
}

/** Remembers the run whose end the user has confirmed, so it is not shown again. */
const ACK_KEY = 'nabiman_update_ack';
export function acknowledged(startedAt: string): boolean {
  try { return localStorage.getItem(ACK_KEY) === startedAt; } catch { return false; }
}
export function acknowledge(startedAt: string): void {
  try { localStorage.setItem(ACK_KEY, startedAt); } catch { /* private mode: it may be shown once more */ }
}
