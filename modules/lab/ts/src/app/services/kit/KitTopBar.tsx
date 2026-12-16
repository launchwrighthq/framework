import { type ReactNode, useEffect, useRef } from 'react';

export type Chrome = 'light' | 'dark';

const CHROME_KEY = 'lw-lab-kit-chrome';

/** The light or dark look of the Kit screens, kept in the browser. */
export function readChrome(win: Window): Chrome {
  const kept = win.localStorage.getItem(CHROME_KEY);
  if (kept === 'light' || kept === 'dark') return kept;
  return win.matchMedia?.('(prefers-color-scheme: dark)').matches === true ? 'dark' : 'light';
}

export function keepChrome(win: Window, chrome: Chrome): void {
  win.localStorage.setItem(CHROME_KEY, chrome);
}

export interface KitTopBarProps {
  search: string;
  onSearch(value: string): void;
  chrome: Chrome;
  onChrome(chrome: Chrome): void;
  onHome(): void;
  onLab(): void;
}

/** The bar over the Kit screens: the name, the component search (Ctrl+K or / focuses it), light or dark, and the way back to the Lab. */
export function KitTopBar({ search, onSearch, chrome, onChrome, onHome, onLab }: KitTopBarProps): ReactNode {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const typing = event.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName);
      if ((event.key === 'k' && (event.metaKey || event.ctrlKey)) || (event.key === '/' && !typing)) {
        event.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <header className="kit-top">
      <button type="button" className="kit-top__brand" onClick={onHome}>
        <span className="kit-top__mark" aria-hidden="true" />
        Kit
      </button>
      <label className="kit-search">
        <span className="kit-visually-hidden">Search components</span>
        <input ref={input} type="search" placeholder="Search components" value={search} onChange={(e) => onSearch(e.target.value)} />
        <kbd aria-hidden="true">Ctrl K</kbd>
      </label>
      <div className="kit-top__end">
        <button type="button" className="kit-icon-button" aria-label={chrome === 'dark' ? 'Use the light look' : 'Use the dark look'} aria-pressed={chrome === 'dark'} onClick={() => onChrome(chrome === 'dark' ? 'light' : 'dark')}>
          <span className={`kit-chrome-icon kit-chrome-icon--${chrome}`} aria-hidden="true" />
        </button>
        <button type="button" className="kit-link-button" onClick={onLab}>
          Experiments
        </button>
      </div>
    </header>
  );
}
