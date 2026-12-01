import React, { useState } from 'react';
import { useT } from '../../shared/i18n';
import { DEFAULT_TERMINAL_SETTINGS, TerminalSettings, useTerminalSettings } from './settings';
import FontPicker from './FontPicker';
import RendererSettings from './RendererSettings';
import TerminalColourSetting from './TerminalColourSetting';
import { readTerminalColourMode, TerminalColourMode, writeTerminalColourMode } from './terminalColours';
import { readRendererChoice, RendererChoice, writeRendererChoice } from './renderers';
import { formatNumber } from '../../shared/i18n/format';

const SCROLLBACK_PRESETS = [1000, 5000, 10000, 50000, 100000];
const TIMEOUT_PRESETS: { label: string; value: number }[] = [
  { label: '30m', value: 1800 },
  { label: '1h', value: 3600 },
  { label: '6h', value: 21600 },
  { label: '24h', value: 86400 },
  { label: '7d', value: 604800 },
];

/**
 * Terminal preferences: history size, keep-alive, the font and its size.
 * Shown in the ⚙ dialog and in the remote workspace's settings; `onDone`
 * is told after a save and on cancel (the dialog closes then).
 */
export default function TerminalSettingsForm({ onDone }: { onDone?: () => void }) {
  const { t } = useT();
  const { settings, save, loadError } = useTerminalSettings();
  const [draft, setDraft] = useState<TerminalSettings>(settings);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  // 이 브라우저에만 저장되는 값 (서버 설정과 따로)
  const [renderer, setRenderer] = useState<RendererChoice>(readRendererChoice);
  const [colours, setColours] = useState<TerminalColourMode>(readTerminalColourMode);

  const set = <K extends keyof TerminalSettings>(key: K, value: TerminalSettings[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const handleSave = async () => {
    setSaving(true);
    const error = await save({
      ...draft,
      scrollback_lines: Math.min(200000, Math.max(100, Math.floor(draft.scrollback_lines) || 5000)),
      font_size: Math.min(28, Math.max(8, Math.floor(draft.font_size) || 14)),
      keepalive_interval_secs: Math.min(3600, Math.max(5, Math.floor(draft.keepalive_interval_secs) || 30)),
    });
    setSaving(false);
    if (error) { setMessage(error); return; }
    writeRendererChoice(renderer);
    writeTerminalColourMode(colours);
    setMessage(t('terminal.settingsSaved'));
    onDone?.();
  };

  return (
    <div className="term-settings-form">
        {(message || loadError) && <div role="alert" className="message" onClick={() => setMessage('')}>{message || loadError}</div>}

        <div className="form-group">
          <label>{t('terminal.scrollbackLines')}</label>
          <div className="filter-row">
            <input
              type="number" min={100} max={200000} step={100}
              className="filter-input" style={{ width: 140 }}
              value={draft.scrollback_lines}
              onChange={(e) => set('scrollback_lines', parseInt(e.target.value, 10) || 0)}
            />
            {SCROLLBACK_PRESETS.map((n) => (
              <button
                key={n} type="button"
                className={`btn btn-sm ${draft.scrollback_lines === n ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => set('scrollback_lines', n)}
              >{formatNumber(n)}</button>
            ))}
          </div>
          <small className="text-secondary">{t('terminal.scrollbackHint')}</small>
        </div>

        <div className="form-group">
          <label>
            <input
              type="checkbox" checked={draft.keepalive}
              onChange={(e) => set('keepalive', e.target.checked)}
            />{' '}
            {t('terminal.keepalive')}
          </label>
          <small className="text-secondary">{t('terminal.keepaliveHint')}</small>
        </div>

        <div className="form-group">
          <label>{t('terminal.keepaliveInterval')}</label>
          <input
            type="number" min={5} max={3600} className="filter-input" style={{ width: 140 }}
            value={draft.keepalive_interval_secs}
            onChange={(e) => set('keepalive_interval_secs', parseInt(e.target.value, 10) || 0)}
          />
          <small className="text-secondary">{t('terminal.keepaliveIntervalHint')}</small>
        </div>

        {!draft.keepalive && (
          <div className="form-group">
            <label>{t('terminal.idleTimeout')}</label>
            <div className="filter-row">
              <button
                type="button"
                className={`btn btn-sm ${draft.idle_timeout_secs === 0 ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => set('idle_timeout_secs', 0)}
              >{t('terminal.permanent')}</button>
              {TIMEOUT_PRESETS.map((p) => (
                <button
                  key={p.value} type="button"
                  className={`btn btn-sm ${draft.idle_timeout_secs === p.value ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => set('idle_timeout_secs', p.value)}
                >{p.label}</button>
              ))}
            </div>
            <small className="text-secondary">{t('terminal.idleTimeoutHint')}</small>
          </div>
        )}

        <div className="form-group">
          <label>
            <input
              type="checkbox" checked={draft.restore_scrollback}
              onChange={(e) => set('restore_scrollback', e.target.checked)}
            />{' '}
            {t('terminal.restoreScrollback')}
          </label>
          <small className="text-secondary">{t('terminal.restoreScrollbackHint')}</small>
        </div>

        <FontPicker value={draft.font_family} size={draft.font_size} onChange={(id) => set('font_family', id)} />

        <div className="form-group">
          <label>{t('terminal.fontSize')}</label>
          <input
            type="number" min={8} max={28} className="filter-input" style={{ width: 140 }}
            value={draft.font_size}
            onChange={(e) => set('font_size', parseInt(e.target.value, 10) || 0)}
          />
        </div>

        <TerminalColourSetting value={colours} onChange={setColours} />

        <RendererSettings value={renderer} onChange={setRenderer} fontFamily={draft.font_family} fontSize={draft.font_size} />

        <div className="btn-group">
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? t('common.working') : t('common.save')}
          </button>
          <button className="btn btn-secondary" onClick={() => { setDraft(DEFAULT_TERMINAL_SETTINGS); setRenderer('auto'); setColours('theme'); }}>
            {t('terminal.resetDefaults')}
          </button>
          {onDone && <button className="btn btn-secondary" onClick={onDone}>{t('common.cancel')}</button>}
        </div>
    </div>
  );
}
