import type { ITheme, Terminal } from 'xterm';
import { DEFAULT_THEME, THEMES, ThemeId } from '../../shared/theme/presets';
import { freshLettersSoon } from './atlasCare';

/**
 * The terminal's colours. By default they follow the page theme (a light
 * terminal on the Light theme, each dark theme's own background otherwise);
 * "always dark" keeps the classic dark terminal whatever the page looks like.
 * The choice is kept per browser, like the theme itself.
 */
export type TerminalColourMode = 'theme' | 'dark';

const STORAGE_KEY = 'nabiman_terminal_colours';
const CHANGED = 'nabiman:terminal-colours';

/** The colours terminals had before they followed the theme; "always dark". */
export const CLASSIC: ITheme = {
  background: '#0f1923', foreground: '#e0e6ed', cursor: '#3b82f6', cursorAccent: '#0f1923',
  selectionBackground: '#3b82f655', selectionForeground: '#ffffff', selectionInactiveBackground: '#3b82f633',
  black: '#1a2634', red: '#e74c3c', green: '#2ecc71', yellow: '#f39c12', blue: '#3b82f6',
  magenta: '#9b59b6', cyan: '#1abc9c', white: '#e0e6ed',
  brightBlack: '#4a5a6a', brightRed: '#ff6b6b', brightGreen: '#6bff8d', brightYellow: '#ffd93d',
  brightBlue: '#6bb3ff', brightMagenta: '#c471ed', brightCyan: '#45e6c6', brightWhite: '#ffffff',
};

/**
 * The sixteen colours on a white background. Programs print "white" and
 * "yellow" expecting a dark screen, so those are deepened until they read on
 * white (contrast at least 4.5:1 for every colour used as text).
 */
const LIGHT_ANSI: ITheme = {
  black: '#24292f', red: '#cf222e', green: '#116329', yellow: '#7d4e00', blue: '#0969da',
  magenta: '#8250df', cyan: '#1b7c83', white: '#57606a',
  brightBlack: '#57606a', brightRed: '#a40e26', brightGreen: '#1a7f37', brightYellow: '#633c01',
  brightBlue: '#0550ae', brightMagenta: '#6639ba', brightCyan: '#116369', brightWhite: '#24292f',
};

/** The colours for one page theme in one mode. */
export function terminalPalette(themeId: string, mode: TerminalColourMode): ITheme {
  const theme = THEMES[themeId as ThemeId];
  if (mode === 'dark' || !theme) return CLASSIC;
  if (theme.mode === 'light') {
    return {
      ...LIGHT_ANSI,
      background: '#ffffff', foreground: '#1f2328', cursor: theme.primary, cursorAccent: '#ffffff',
      selectionBackground: `${theme.primary}40`, selectionForeground: '#1f2328', selectionInactiveBackground: `${theme.primary}26`,
    };
  }
  return {
    ...CLASSIC,
    background: theme.bg, foreground: theme.text, cursor: theme.primary, cursorAccent: theme.bg,
    selectionBackground: `${theme.primary}55`, selectionInactiveBackground: `${theme.primary}33`,
    // "Black" text and blocks must stand apart from the background.
    black: theme.surfaceAlt,
  };
}

export function readTerminalColourMode(): TerminalColourMode {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'dark' ? 'dark' : 'theme';
  } catch {
    return 'theme';
  }
}

export function writeTerminalColourMode(mode: TerminalColourMode): void {
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch { /* storage blocked or full: only what this browser remembers is lost */ }
  window.dispatchEvent(new Event(CHANGED));
}

function pageTheme(): string {
  return document.documentElement.getAttribute('data-theme') || DEFAULT_THEME;
}

/** What a terminal should be painted with right now. */
export function currentPalette(): ITheme {
  return terminalPalette(pageTheme(), readTerminalColourMode());
}

const followed = new Set<Terminal>();
let stopWatching: (() => void) | null = null;

/** Paint every open terminal, and the frames around them, with the current colours. */
function repaint(): void {
  const palette = currentPalette();
  const root = document.documentElement.style;
  root.setProperty('--term-bg', palette.background ?? '');
  root.setProperty('--term-fg', palette.foreground ?? '');
  followed.forEach((term) => {
    try { term.options.theme = palette; } catch { /* the terminal is gone */ }
  });
  // Every terminal changed at once; their shared glyph pictures are redrawn together.
  if (followed.size > 0) freshLettersSoon();
}

/** Start keeping the colours in step with the theme and the setting (idempotent). */
export function watchTerminalColours(): void {
  if (stopWatching) return;
  const observer = new MutationObserver(repaint);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const onStorage = (e: StorageEvent) => { if (e.key === STORAGE_KEY) repaint(); };
  window.addEventListener(CHANGED, repaint);
  window.addEventListener('storage', onStorage);
  stopWatching = () => {
    observer.disconnect();
    window.removeEventListener(CHANGED, repaint);
    window.removeEventListener('storage', onStorage);
    stopWatching = null;
  };
  repaint();
}

/** Keep `term` painted like the page; call the returned function when it is disposed. */
export function followTheme(term: Terminal): () => void {
  followed.add(term);
  watchTerminalColours();
  return () => { followed.delete(term); };
}
