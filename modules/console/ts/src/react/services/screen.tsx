// The screens outside the shell. Sign-in, signed out, no access and failed share a frame with the
// brand over a card. The loading screen centres the brand and a ring on both axes.
import { isValidElement, type ReactNode } from 'react';
import { brandParts, type ConsoleBrandOption } from './brand.tsx';
import { type ConsoleIconName, Icon } from './icons.tsx';
import { useLoaderGrace } from './loader-grace.mts';
import './css/screen.css';

/** The brand mark and name of a screen. */
export function ScreenBrand({ brand }: { brand: ConsoleBrandOption }): ReactNode {
  const parts = brandParts(brand);
  if (parts === null) return null;
  return (
    <div className="lw-console-screen-brand">
      {parts.mark}
      <span>{parts.name}</span>
    </div>
  );
}

export function ScreenFrame({ brand, testId, children }: { brand?: ConsoleBrandOption; testId: string; children: ReactNode }): ReactNode {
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
  brand?: ConsoleBrandOption;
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

/** The mark and the name of the loading screen, as `consoleLoaderHtml` writes them. A node brand shows as the name only. */
function LoaderBrand({ brand }: { brand: ConsoleBrandOption }): ReactNode {
  const parts = brandParts(brand);
  if (parts === null) return null;
  const logo = typeof brand === 'object' && brand !== null && !isValidElement(brand) && 'logo' in brand && typeof brand.logo === 'string' ? brand.logo : null;
  const mark =
    logo !== null ? (
      <img className="lw-console-loader-mark" src={logo} alt="" />
    ) : typeof brand === 'string' ? (
      <span className="lw-console-loader-mark" aria-hidden="true">
        {brand.slice(0, 1).toUpperCase()}
      </span>
    ) : null;
  return (
    <div className="lw-console-loader-brand">
      {mark}
      <span className="lw-console-loader-name">{parts.name}</span>
    </div>
  );
}

/**
 * The wait for `me`: the brand, a ring in the primary colour and a status line, centred on the
 * viewport. The ring and the line show after the grace. The box is the box of the static screen.
 */
export function LoadingScreen({ brand, label }: { brand?: ConsoleBrandOption; label: string }): ReactNode {
  const waiting = useLoaderGrace();
  return (
    <main className="lw-console-loader" data-testid="console-loading" aria-busy="true">
      <div className="lw-console-loader-column" role="status" data-wait={waiting ? 'true' : undefined}>
        <LoaderBrand brand={brand} />
        <span className="lw-console-loader-ring" aria-hidden="true" />
        <p className="lw-console-loader-text">{label}</p>
      </div>
    </main>
  );
}
