import React from 'react';
import { useT } from '../../i18n';
import type { ModuleRow, ModuleState } from '../../shared/modules';
import { menuWords, reasonSentence, surfaceWords } from './moduleWords';

const STATES: ModuleState[] = ['off', 'on', 'optional'];

interface Props {
  row: ModuleRow;
  busy: boolean;
  /** Why the last change to this module was refused. */
  error?: string;
  onState: (state: ModuleState) => void;
  onDefault: (on: boolean) => void;
}

/** One module: what it is and includes, how it is doing, and its three-way switch. */
export default function ModuleCard({ row, busy, error, onState, onDefault }: Props) {
  const { t } = useT();
  const name = t(row.name);
  const menus = menuWords(row, t);
  const surfaces = surfaceWords(row, t);
  const settings = row.includes.settings || [];
  return (
    <li className={`mod-row is-${row.state}`} data-module={row.id}>
      <div className="mod-info">
        <div className="mod-head">
          <h3>{name}</h3>
          <span className={`mod-status is-${row.status}`}>{t(`modules.status.${row.status}`)}</span>
          {row.locked && <span className="mod-flag">{t('modules.locked')}</span>}
          {row.restart_required && <span className="mod-flag is-warn">{t('modules.restartRequired')}</span>}
        </div>
        <p className="mod-desc">{t(`${row.name}.desc`)}</p>
        {(row.reasons || []).length > 0 && (
          <ul className="mod-reasons">
            {(row.reasons || []).map((reason) => <li key={`${reason.code}:${reason.detail}`}>{reasonSentence(reason, t)}</li>)}
          </ul>
        )}
        <dl className="mod-includes">
          {menus && <><dt>{t('modules.includes.menus')}</dt><dd>{menus}</dd></>}
          {surfaces && <><dt>{t('modules.includes.screens')}</dt><dd>{surfaces}</dd></>}
          {row.includes.addons.length > 0 && <><dt>{t('modules.includes.addons')}</dt><dd>{row.includes.addons.map((a) => <code key={a}>{a}</code>)}</dd></>}
          {settings.length > 0 && <><dt>{t('modules.includes.settings')}</dt><dd>{settings.map((s) => <code key={s}>{s}</code>)}</dd></>}
        </dl>
      </div>
      <div className="mod-control">
        <div className="mod-seg" role="radiogroup" aria-label={t('modules.stateOf', { name })} data-pos={STATES.indexOf(row.state)}>
          {STATES.map((state) => {
            const refused = state === 'optional' && !row.optional_allowed;
            return (
              <button key={state} type="button" role="radio" aria-checked={row.state === state}
                className={row.state === state ? 'is-on' : ''}
                disabled={busy || row.locked || refused}
                title={refused ? t('modules.optionalNotAllowed') : undefined}
                onClick={() => { if (row.state !== state) onState(state); }}>
                {t(`modules.state.${state}`)}
              </button>
            );
          })}
        </div>
        {!row.optional_allowed && !row.locked && <p className="mod-hint">{t('modules.optionalNotAllowed')}</p>}
        {row.state === 'optional' && (
          <label className="mod-default">
            <span>
              <strong>{t('modules.defaultOn')}: {t(row.default_on ? 'modules.defaultOn.on' : 'modules.defaultOn.off')}</strong>
              <em>{t('modules.defaultOnHint')}</em>
            </span>
            <input type="checkbox" role="switch" className="mod-switch" checked={row.default_on} disabled={busy}
              aria-label={t('modules.defaultOn')} onChange={(e) => onDefault(e.target.checked)} />
          </label>
        )}
        {error && <p className="mod-error" role="alert">{error}</p>}
      </div>
    </li>
  );
}
