import { categories } from '../../nav';
import type { TFn } from '../../i18n';
import type { ModuleReason, ModuleRow } from '../../shared/modules';

/** Every reason the server can give for a module's status (backend/src/modules/status.rs). */
export const REASON_CODES = [
  'addon_missing', 'addon_optional_missing', 'rack_not_configured', 'restart_required', 'mec_collector_failing', 'mec_mock_mode',
  'recording_not_enabled', 'dictation_not_configured', 'api_tokens_disabled', 'service_mode_unavailable', 'locked',
] as const;

/** A reason in plain words; a code this version does not know is shown as it came. */
export function reasonSentence(reason: ModuleReason, t: TFn): string {
  if ((REASON_CODES as readonly string[]).includes(reason.code)) return t(`modules.reason.${reason.code}`, { detail: reason.detail });
  return reason.detail ? t('modules.reason.unknown', { code: reason.code, detail: reason.detail }) : reason.code;
}

/** Why a change was refused (409), as a sentence. */
export const ERROR_CODES = ['MODULE_OPTIONAL_NOT_ALLOWED', 'MODULE_NOT_IN_PLAN', 'MODULE_LOCKED'];
export function errorSentence(code: string | undefined, message: string, t: TFn): string {
  if (code && ERROR_CODES.includes(code)) return t(`modules.error.${code}`);
  return t('modules.error.generic', { message: message || t('common.error') });
}

/** How many menu names are spelled out before "외 N개". */
const SHOWN_MENUS = 6;

/** The module's menu items, by the names the menu shows. */
export function menuWords(row: ModuleRow, t: TFn): string {
  const tabs = row.includes.tabs;
  if (tabs.length === 0) return '';
  // A module that is a whole menu is named by the menu.
  const whole = categories.find((cat) => cat.tabs.length === tabs.length && cat.tabs.every((tab) => tabs.includes(tab.key)));
  if (whole) return t('modules.includes.wholeMenu', { menu: t(whole.labelKey) });
  const labels = categories.flatMap((cat) => cat.tabs).filter((tab) => tabs.includes(tab.key)).map((tab) => t(tab.labelKey));
  const shown = labels.slice(0, SHOWN_MENUS).join(', ');
  return labels.length > SHOWN_MENUS ? `${shown} ${t('modules.includes.more', { count: labels.length - SHOWN_MENUS })}` : shown;
}

/** What of the module is on screen besides menus ("" when it is menus only). */
export function surfaceWords(row: ModuleRow, t: TFn): string {
  const key = `${row.name}.surfaces`;
  const words = t(key);
  return words === key ? '' : words;
}
