// The header switch between the system, light and dark theme. The choice sets `data-theme` on
// <html>, which the theme CSS reads, and stays in this browser's localStorage.
import { type ReactNode, useEffect, useState } from 'react';
import { useConsole } from './context.tsx';
import { type ConsoleIconName, Icon } from './icons.tsx';
import { THEME_KEY } from './theme-key.mts';

export type ThemeChoice = 'system' | 'light' | 'dark';

const CHOICES: readonly { value: ThemeChoice; icon: ConsoleIconName }[] = [
  { value: 'system', icon: 'monitor' },
  { value: 'light', icon: 'sun' },
  { value: 'dark', icon: 'moon' },
];

/** The stored choice. A browser that blocks storage (a private window, a policy) gives `system`. */
export function storedTheme(storage: () => Pick<Storage, 'getItem'>): ThemeChoice {
  let value: string | null = null;
  try {
    value = storage().getItem(THEME_KEY);
  } catch (cause) {
    console.warn('The console cannot read its theme choice from localStorage', cause);
  }
  return value === 'light' || value === 'dark' ? value : 'system';
}

/** Sets or clears `data-theme` on `root`. `system` clears it, so `prefers-color-scheme` decides. */
export function applyTheme(root: HTMLElement, choice: ThemeChoice): void {
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', choice);
}

function save(choice: ThemeChoice): void {
  try {
    if (choice === 'system') window.localStorage.removeItem(THEME_KEY);
    else window.localStorage.setItem(THEME_KEY, choice);
  } catch (cause) {
    console.warn('The console cannot store its theme choice in localStorage', cause);
  }
}

export function ThemeSwitch(): ReactNode {
  const { t } = useConsole();
  const [choice, setChoice] = useState<ThemeChoice>(() => storedTheme(() => window.localStorage));
  useEffect(() => applyTheme(document.documentElement, choice), [choice]);
  return (
    <div className="lw-console-theme" role="group" aria-label={t('console.shell.theme')}>
      {CHOICES.map((c) => (
        <button
          key={c.value}
          type="button"
          aria-pressed={choice === c.value}
          aria-label={t(`console.shell.theme.${c.value}`)}
          title={t(`console.shell.theme.${c.value}`)}
          onClick={() => {
            setChoice(c.value);
            save(c.value);
          }}
        >
          <Icon name={c.icon} size={16} />
        </button>
      ))}
    </div>
  );
}
