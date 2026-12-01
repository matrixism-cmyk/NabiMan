import type { Terminal } from 'xterm';
import { CLASSIC, followTheme, terminalPalette, writeTerminalColourMode } from './terminalColours';
import { THEMES } from '../../shared/theme/presets';

const ANSI = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'] as const;

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('terminal colours', () => {
  afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  it('keeps the classic dark terminal when asked, or for an unknown theme', () => {
    expect(terminalPalette('light', 'dark')).toBe(CLASSIC);
    expect(terminalPalette('no-such-theme', 'theme')).toBe(CLASSIC);
  });

  it('gives each dark theme its own background and accent', () => {
    for (const id of ['carbon', 'midnight', 'forest', 'royal', 'slate'] as const) {
      const p = terminalPalette(id, 'theme');
      expect(p.background).toBe(THEMES[id].bg);
      expect(p.cursor).toBe(THEMES[id].primary);
      expect(contrast(p.foreground!, p.background!)).toBeGreaterThan(7);
    }
  });

  it('makes every colour readable on the light terminal', () => {
    const p = terminalPalette('light', 'theme');
    expect(p.background).toBe('#ffffff');
    for (const name of ANSI) expect([name, contrast(p[name]!, '#ffffff') >= 4.5]).toEqual([name, true]);
    expect(contrast(p.foreground!, '#ffffff')).toBeGreaterThan(7);
  });

  it('repaints open terminals when the theme or the setting changes, and stops when told', async () => {
    const term = { options: {} as { theme?: { background?: string } } };
    document.documentElement.setAttribute('data-theme', 'carbon');
    const unfollow = followTheme(term as unknown as Terminal);
    expect(term.options.theme?.background).toBe(THEMES.carbon.bg);
    expect(document.documentElement.style.getPropertyValue('--term-bg')).toBe(THEMES.carbon.bg);

    document.documentElement.setAttribute('data-theme', 'light');
    await settle();
    expect(term.options.theme?.background).toBe('#ffffff');

    writeTerminalColourMode('dark');
    expect(term.options.theme).toBe(CLASSIC);

    writeTerminalColourMode('theme');
    unfollow();
    document.documentElement.setAttribute('data-theme', 'midnight');
    await settle();
    expect(term.options.theme?.background).toBe('#ffffff');
  });
});
