import React, { useEffect } from 'react';
import { useT } from '../../shared/i18n';
import { TerminalColourMode, watchTerminalColours } from './terminalColours';

/** Whether terminals follow the page theme or stay dark; kept per browser. */
export default function TerminalColourSetting({ value, onChange }: {
  value: TerminalColourMode;
  onChange: (v: TerminalColourMode) => void;
}) {
  const { t } = useT();
  // The font sample beside this is painted like the terminals, open or not.
  useEffect(() => { watchTerminalColours(); }, []);
  return (
    <div className="form-group">
      <label>{t('terminal.colours')}</label>
      <div className="filter-row">
        {(['theme', 'dark'] as TerminalColourMode[]).map((m) => (
          <button
            key={m} type="button" aria-pressed={value === m}
            className={`btn btn-sm ${value === m ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => onChange(m)}
          >{t(m === 'theme' ? 'terminal.coloursTheme' : 'terminal.coloursDark')}</button>
        ))}
      </div>
      <small className="text-secondary">{t('terminal.coloursHint')}</small>
    </div>
  );
}
