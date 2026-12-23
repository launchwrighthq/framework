/** @jsxImportSource react */
import type { HTMLAttributes, ReactNode } from 'react';
import { linkState } from '../../services/link-state.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/chip.css';

export interface ChipProps extends Omit<HTMLAttributes<HTMLElement>, 'children'> {
  label: ReactNode;
  /** The height: `md` is 32 px (default), `sm` is 24 px. */
  size?: 'sm' | 'md' | undefined;
  /** The state of a chip that is on or off, such as a filter. A button gets `aria-pressed`, and a link gets `aria-current`. */
  selected?: boolean | undefined;
  /** Before the label, such as an icon or a small picture. */
  icon?: ReactNode;
  /** After the label, such as a chevron or a count. */
  end?: ReactNode;
  /** Makes the chip a link. Without `href` and `onClick` the chip is plain text. */
  href?: string | undefined;
  target?: string | undefined;
  rel?: string | undefined;
  disabled?: boolean | undefined;
  /** Adds the class `lw-chip--<skin>`, which the CSS of the product styles. */
  skin?: string | undefined;
}

/** A short label in a pill: a filter that is on or off, a link, or plain text. */
export function Chip({ label, size, selected, icon, end, href, target, rel, disabled, skin, className, onClick, ...rest }: ChipProps): ReactNode {
  const k = useKitClass('chip');
  const live = href !== undefined || onClick !== undefined;
  const classes = cx(k('root', size === 'sm' && 'sm', live && 'live', selected && 'selected', skin), className);
  const content = (
    <>
      {icon ? <span className={k('icon')}>{icon}</span> : null}
      <span className={k('label')}>{label}</span>
      {end ? <span className={k('end')}>{end}</span> : null}
    </>
  );
  if (href !== undefined) {
    return (
      <a {...rest} className={classes} aria-current={selected ? 'true' : undefined} onClick={disabled ? undefined : onClick} {...linkState({ href, target, rel }, disabled)}>
        {content}
      </a>
    );
  }
  if (onClick === undefined) {
    return (
      <span {...rest} className={classes}>
        {content}
      </span>
    );
  }
  return (
    <button {...rest} type="button" className={classes} aria-pressed={selected} disabled={disabled} onClick={onClick}>
      {content}
    </button>
  );
}
