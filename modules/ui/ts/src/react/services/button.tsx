/** @jsxImportSource react */
import { type AnchorHTMLAttributes, type ButtonHTMLAttributes, type MouseEvent, type ReactNode, useEffect } from 'react';
import type { SkinProps } from '../../services/classes.mts';
import { BusyMachine } from '../../services/machines/busy.mts';
import { cx, useKitClass, useKitPlatform } from './context.tsx';
import { useKitMachine } from './machine.mts';
import '../../services/kit-css/button.css';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'link' | 'danger';

/** The `icon` sizes are squares of 36, 32 and 24 px for one icon. Give such a button an `aria-label`. */
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg' | 'icon' | 'icon-sm' | 'icon-xs';

/** The class of each shape. The class `icon` belongs to the size of that name. */
const SHAPES = { icon: 'square', circle: 'circle' } as const;

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, SkinProps {
  variant?: ButtonVariant | undefined;
  size?: ButtonSize;
  /** One icon in a box as wide as it is high: `icon` keeps the corners of a button, `circle` is round. Give it an `aria-label`. */
  shape?: 'icon' | 'circle' | undefined;
  /** Fills the width of its parent. */
  fullWidth?: boolean | undefined;
  /** Fires the `selection` haptic of the host on a click. It needs a `KitProvider` with `platform`. */
  haptic?: boolean | undefined;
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

export function Button(props: ButtonProps): ReactNode {
  const { variant, size, shape, fullWidth, skin, haptic, loading, icon, href, target, rel, className, type, disabled, children, ...rest } = props;
  const k = useKitClass('button');
  const platform = useKitPlatform();
  const shown = useBusy(loading === true);
  const busy = loading === true || shown;
  const off = disabled === true || busy;
  const square = shape !== undefined || size?.startsWith('icon') === true;
  const look = shown && (square ? 'busy' : !icon && 'busy-lead');
  const shared = {
    className: cx(k('root', variant ?? 'primary', size ?? 'md', shape && SHAPES[shape], fullWidth && 'full', look, skin), className),
    'aria-busy': busy ? ('true' as const) : undefined,
    onClick: (event: MouseEvent<HTMLButtonElement>): void => {
      if (haptic) platform?.haptic('selection');
      rest.onClick?.(event);
    },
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
  const link = { ...rest, ...shared } as unknown as AnchorHTMLAttributes<HTMLAnchorElement>;
  // A link has no disabled state: without an address it takes no focus and goes nowhere.
  const state = off ? { role: 'link', 'aria-disabled': 'true' as const, onClick: undefined } : { href, target, rel };
  return (
    <a {...link} {...state}>
      {content}
    </a>
  );
}
