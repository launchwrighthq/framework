/** @jsxImportSource react */
import { type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode, useEffect } from 'react';
import { BusyMachine } from '../../services/machines/busy.mts';
import { cx, useKitClass } from './context.tsx';
import { useKitMachine } from './machine.mts';
import '../../services/kit-css/button.css';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'link' | 'danger';

/** The `icon` sizes are squares of 36, 32 and 24 px for one icon. Give such a button an `aria-label`. */
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg' | 'icon' | 'icon-sm' | 'icon-xs';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant | undefined;
  size?: ButtonSize;
  /**
   * Marks the button busy (`aria-busy`) and blocks clicks at once. The spinner shows after 200 ms
   * and stays 400 ms at least. The width of the button does not change.
   */
  loading?: boolean | undefined;
  /** A leading icon, such as `<Plus />` of `lucide-react` on a create action. */
  icon?: ReactNode;
  /** Renders a link (`<a>`) to this address with the look of the button. */
  href?: string | undefined;
  /** The `target` of the link. */
  target?: string | undefined;
  /** The `rel` of the link. */
  rel?: string | undefined;
}

/** True while the spinner of a button shows. */
function useBusy(loading: boolean): boolean {
  const m = useKitMachine(undefined, () => new BusyMachine());
  useEffect(() => m.update(loading), [m, loading]);
  useEffect(() => () => m.stop(), [m]);
  return m.state().shown;
}

export function Button({ variant, size, loading, icon, href, target, rel, className, type, disabled, children, ...rest }: ButtonProps): ReactNode {
  const k = useKitClass('button');
  const shown = useBusy(loading === true);
  const busy = loading === true || shown;
  const off = disabled === true || busy;
  const square = size?.startsWith('icon') === true;
  const look = shown && (square ? 'busy' : !icon && 'busy-lead');
  const shared = {
    className: cx(k('root', variant ?? 'primary', size ?? 'md', look), className),
    'aria-busy': busy ? ('true' as const) : undefined,
  };
  const content = (
    <>
      {shown ? <span className={k('spinner')} aria-hidden="true" /> : null}
      {shown && !square ? null : icon}
      {children}
    </>
  );
  if (href === undefined) {
    return (
      <button {...rest} {...shared} type={type ?? 'button'} disabled={off}>
        {content}
      </button>
    );
  }
  const link = rest as unknown as AnchorHTMLAttributes<HTMLAnchorElement>;
  // A link has no disabled state: without an address it takes no focus and goes nowhere.
  const state = off ? { role: 'link', 'aria-disabled': 'true' as const, onClick: undefined } : { href, target, rel };
  return (
    <a {...link} {...shared} {...state}>
      {content}
    </a>
  );
}
