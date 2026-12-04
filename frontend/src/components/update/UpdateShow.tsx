import React, { useEffect, useRef, useState } from 'react';
import Modal from '../../shared/ui/Modal';
import { useT } from '../../i18n';
import UpdateShowEnd from './UpdateShowEnd';
import UpdateShowScene from './UpdateShowScene';
import { ShowEnd, spokenSeconds, stageSeconds, useStagePlayback } from './updatePlayback';
import { FieldMode, startField } from './updateShowField';
import { UpdateRun } from './updateTypes';
import './update-show.css';

interface Props {
  /** The run to show: in progress, or the one that just ended. */
  run: UpdateRun;
  /** The server is not answering: it is restarting. */
  away: boolean;
  /** It has not answered for too long. */
  lost: boolean;
  /** 확인 at the end: the caller remembers the run and reloads the page. */
  onConfirm: () => void;
  /** "Continue in the background": back to the plain progress list. */
  onBackground: () => void;
}

const FIELD: Record<string, FieldMode> = {
  download: 'inflow', verify: 'orbit', backup: 'still', switch: 'swap', restart: 'drift', health: 'pulse',
  done: 'burst', rolled_back: 'fall', failed: 'fall',
};

function useReducedMotion(): boolean {
  const query = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const [reduced, setReduced] = useState(Boolean(query?.matches));
  useEffect(() => {
    if (!query?.addEventListener) return undefined;
    const changed = () => setReduced(query.matches);
    query.addEventListener('change', changed);
    return () => query.removeEventListener('change', changed);
    // The query object is the same for the life of the page.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return reduced;
}

/** How the two versions are drawn: which one is the installed one right now. */
function versionState(run: UpdateRun, order: string[], shown: number, end: ShowEnd | null): 'before' | 'after' | 'undone' | 'unsure' {
  if (end === 'done') return 'after';
  if (end === 'rolled_back') return 'undone';
  if (end === 'failed') return run.stages.some((s) => s.stage === 'switch') ? 'unsure' : 'undone';
  return shown > order.indexOf('switch') ? 'after' : 'before';
}

/**
 * An update or a rollback as it happens, over the page: the ring of stages
 * with the current stage's picture inside, the two versions, and — once it has
 * ended — what happened and one button. It stays through the server's restart,
 * and Escape does not close it.
 */
export default function UpdateShow({ run, away, lost, onConfirm, onBackground }: Props) {
  const { t } = useT();
  const still = useReducedMotion();
  const { order, shown, end } = useStagePlayback(run, away);
  const stageName = end ?? order[shown] ?? 'requested';
  const times = stageSeconds(run);
  const heroRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const modeRef = useRef<FieldMode>('idle');
  const rollback = run.action === 'rollback';
  modeRef.current = end === 'done' && rollback ? 'idle' : FIELD[stageName] ?? 'idle';
  const confirmed = useRef(false);
  const confirm = () => { if (!confirmed.current) { confirmed.current = true; onConfirm(); } };
  const confirmNow = useRef(confirm);
  confirmNow.current = confirm;
  const stuck = lost && !end;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (still || !canvas) return undefined;
    return startField(canvas, () => modeRef.current, () => {
      const box = canvas.getBoundingClientRect();
      const ring = heroRef.current?.querySelector('.ushow-scene')?.getBoundingClientRect();
      return ring ? { x: ring.left - box.left + ring.width / 2, y: ring.top - box.top + ring.height / 2, r: ring.width * 0.435 } : { x: box.width / 2, y: box.height / 2, r: 90 };
    });
  }, [still]);

  // At the end the one button has the focus, and Enter presses it wherever the focus went.
  useEffect(() => {
    if (!end && !stuck) return undefined;
    confirmRef.current?.focus();
    if (!end) return undefined;
    const enter = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || (e.target instanceof Element && e.target.closest('.common-modal'))) return;
      e.preventDefault(); confirmNow.current();
    };
    document.addEventListener('keydown', enter);
    return () => document.removeEventListener('keydown', enter);
  }, [end, stuck]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' || !end) return false;
    if (e.target instanceof Element && e.target.closest('button, summary, a')) return false;
    confirm();
    return true;
  };

  const versions = versionState(run, order, shown, end);
  const explain = (stage: string) => {
    const own = `update.show.now.${run.action}.${stage}`;
    return t(own) === own ? t(`update.show.now.${stage}`) : t(own);
  };

  return (
    <Modal onClose={() => {}} title={t(rollback ? 'update.show.title.rollback' : 'update.show.title.update')} className={`ushow ushow-${stageName} ${end ? 'is-ended' : ''}`} onKey={onKey} initialFocus={heroRef}>
      {/* The focus starts here, not on a button: a stray Enter after "update now" must not put the view away. */}
      <div className="ushow-hero" ref={heroRef} tabIndex={-1}>
        {!still && <canvas ref={canvasRef} className="ushow-field" aria-hidden="true" />}
        <UpdateShowScene order={order} shown={shown} end={end} still={still} festive={!rollback} />
        <p className={`ushow-versions is-${versions}`} role="img" aria-label={t(`update.progress.${run.action}`, { from: run.from ?? '?', to: run.to ?? '?' })}>
          <span className="ushow-ver is-from">{run.from ?? '?'}</span>
          <svg className="ushow-arrow" viewBox="0 0 56 16" aria-hidden="true" focusable="false"><path className="ushow-arrow-line" d="M2 8 h44" /><path d="M42 3 l8 5 l-8 5" /></svg>
          <span className="ushow-ver is-to">{run.to ?? '?'}</span>
        </p>
      </div>

      {end ? <UpdateShowEnd run={run} end={end} stoppedAt={order[shown]} /> : (
        <p className="ushow-now" role="status" aria-live="polite">
          <strong>{t(`update.stage.${stageName}`)}</strong>
          <span>{explain(stageName)}</span>
        </p>
      )}
      {stuck && <p className="ushow-lost" role="alert">{t('update.lost')}</p>}

      <ol className="ushow-rail" aria-label={t('update.progress')} style={{ '--ushow-stops': order.length } as React.CSSProperties}>
        {order.map((stage, i) => {
          const state = end === 'done' || i < shown ? 'done' : i === shown ? (end ? 'bad' : 'current') : 'pending';
          const took = state === 'done' && times[stage] !== undefined ? spokenSeconds(times[stage]) : null;
          return (
            <li key={stage} className={`ushow-stop is-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
              <span className="ushow-stop-mark" aria-hidden="true" />
              <span className="ushow-stop-name">{t(`update.stage.${stage}`)}</span>
              <span className="ushow-stop-time">{took ? t(took.key, took.vars) : state === 'current' ? t('update.stageState.current') : state === 'bad' ? t('update.show.stopped') : ''}</span>
            </li>
          );
        })}
      </ol>

      <div className={`ushow-foot ${end ? 'is-end' : ''}`}>
        {end ? <button type="button" ref={confirmRef} className="btn btn-primary ushow-confirm" onClick={confirm}>{t('common.confirm')}</button> : (
          <>
            <span className="ushow-who">{run.requested_by ? t('update.requestedBy', { user: run.requested_by }) : ''}</span>
            {stuck
              ? <button type="button" ref={confirmRef} className="btn btn-secondary" onClick={onBackground}>{t('common.close')}</button>
              : <button type="button" className="ushow-background" onClick={onBackground}>{t('update.show.background')}</button>}
          </>
        )}
      </div>
    </Modal>
  );
}
