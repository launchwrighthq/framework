// The frame of every console screen outside the shell: sign-in, signed out, no access, failed and
// loading. It centers one column on the page ground, with the brand above it.
import { Spinner } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { type ConsoleIconName, Icon } from './icons.tsx';

/** The brand mark and name of a screen. A string brand gives its first letter as the mark. */
export function ScreenBrand({ brand }: { brand: ReactNode }): ReactNode {
  if (brand === undefined || brand === null || brand === '') return null;
  return (
    <div className="lw-console-screen-brand">
      {typeof brand === 'string' ? (
        <span className="lw-console-mark" aria-hidden="true">
          {brand.slice(0, 1).toUpperCase()}
        </span>
      ) : null}
      <span>{brand}</span>
    </div>
  );
}

export function ScreenFrame({ brand, testId, children }: { brand?: ReactNode; testId: string; children: ReactNode }): ReactNode {
  return (
    <main className="lw-console-screen" data-testid={testId}>
      <div className="lw-console-screen-column">
        <ScreenBrand brand={brand} />
        {children}
      </div>
    </main>
  );
}

export interface StatusScreenProps {
  brand?: ReactNode;
  testId: string;
  icon: ConsoleIconName;
  title: string;
  text?: string;
  /** `alert` for a failure, `status` otherwise. */
  role?: 'alert' | 'status';
  children?: ReactNode;
}

/** A screen that says one thing: an icon tile, a title, a line and the next step. */
export function StatusScreen({ brand, testId, icon, title, text, role = 'status', children }: StatusScreenProps): ReactNode {
  return (
    <ScreenFrame brand={brand} testId={testId}>
      <section className="lw-console-screen-card lw-console-screen-message" role={role}>
        <span className="lw-console-screen-icon" aria-hidden="true">
          <Icon name={icon} size={24} />
        </span>
        <h1 className="lw-console-screen-title">{title}</h1>
        {text ? <p className="lw-console-screen-text">{text}</p> : null}
        {children ? <div className="lw-console-screen-actions">{children}</div> : null}
      </section>
    </ScreenFrame>
  );
}

/** The wait for `me`: the brand and a spinner, so the page does not jump when the shell comes. */
export function LoadingScreen({ brand, label }: { brand?: ReactNode; label: string }): ReactNode {
  return (
    <ScreenFrame brand={brand} testId="console-loading">
      <div className="lw-console-screen-loading">
        <Spinner label={label} />
        <span className="lw-console-screen-text" aria-hidden="true">
          {label}
        </span>
      </div>
    </ScreenFrame>
  );
}
