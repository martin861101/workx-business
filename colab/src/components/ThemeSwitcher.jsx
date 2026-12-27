import React, { useLayoutEffect, useState } from 'react';
import { Check, Monitor, Moon, Palette, Sun } from 'lucide-react';

const themes = {
  violet: ['Royal Violet', '#5b21b6'],
  ocean: ['Ocean Blue', '#1677ff'],
  emerald: ['Sample Emerald', '#059669'],
  slate: ['Obsidian Slate', '#334155'],
  amber: ['Solar Amber', '#d97706'],
  rose: ['Crimson Rose', '#e11d48'],
  graffiti: ['Graffiti', '#a855f7'],
};
const modes = { light: Sun, dark: Moon, system: Monitor };

function preference(key, options, fallback) {
  try {
    const value = localStorage.getItem(key);
    if (Object.hasOwn(options, value)) return value;
  } catch {
    // Storage can be disabled in private browsers.
  }
  return fallback;
}

export default function ThemeSwitcher() {
  const [theme, setTheme] = useState(() => preference('colab_theme', themes, 'violet'));
  const [mode, setMode] = useState(() => preference('colab_mode', modes, 'light'));

  useLayoutEffect(() => {
    const root = document.getElementById('root');
    root.dataset.theme = theme;
    root.dataset.mode = mode;
    try {
      localStorage.setItem('colab_theme', theme);
      localStorage.setItem('colab_mode', mode);
    } catch {
      // Keep the current selection usable without persistent storage.
    }
    return () => {
      delete root.dataset.theme;
      delete root.dataset.mode;
    };
  }, [theme, mode]);

  return (
    <>
      <button type="button" className="theme-trigger" popoverTarget="workspace-theme" aria-label="Theme" title="Theme">
        <Palette size={17} /><span>Theme</span>
      </button>
      <div id="workspace-theme" popover="auto" aria-label="Theme settings">
        <div className="theme-modes" role="group" aria-label="Appearance">
          {Object.entries(modes).map(([value, Icon]) => (
            <button key={value} type="button" aria-pressed={theme !== "graffiti" && mode === value}
              onClick={() => { setMode(value); if (theme === 'graffiti') setTheme('violet'); }}>
              <Icon size={15} />{value}
            </button>
          ))}
        </div>
        {Object.entries(themes).map(([value, [label, color]]) => (
          <button type="button" key={value} aria-pressed={theme === value} onClick={() => setTheme(value)}>
            <span className="theme-swatch" style={{ background: color }} />
            {label}
            {theme === value && <Check size={16} />}
          </button>
        ))}
      </div>
    </>
  );
}
