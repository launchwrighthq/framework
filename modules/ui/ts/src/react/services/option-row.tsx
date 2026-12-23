/** @jsxImportSource react */
import Check from 'lucide-react/icons/check';
import ChevronRight from 'lucide-react/icons/chevron-right';
import { createContext, type HTMLAttributes, type ReactNode, useContext, useId } from 'react';
import { linkState } from '../../services/link-state.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/option-row.css';

/** The `name` that the radios of one list share, so the arrow keys move between them. */
const RowsContext = createContext<string | undefined>(undefined);

export interface OptionRowsProps {
  /** The name of the list for assistive technology. */
  label: string;
  /** `choice` when the rows pick one of a set: the list is then a `radiogroup`. Default `group`. */
  kind?: 'group' | 'choice' | undefined;
  children?: ReactNode;
  className?: string | undefined;
}

/** A framed list of `OptionRow`s. */
export function OptionRows({ label, kind, children, className }: OptionRowsProps): ReactNode {
  const k = useKitClass('option-row');
  const name = useId();
  return (
    <div role={kind === 'choice' ? 'radiogroup' : 'group'} aria-label={label} className={cx(k('list'), className)}>
      <RowsContext.Provider value={name}>{children}</RowsContext.Provider>
    </div>
  );
}

/** `choice` picks one of a set, `open` leads to more, `action` does something, and `text` only states a fact. */
export type OptionRowKind = 'choice' | 'open' | 'action' | 'text';

export interface OptionRowProps extends Omit<HTMLAttributes<HTMLElement>, 'children' | 'onClick'> {
  label: ReactNode;
  /** Default `choice`. A row with a `control` is always `text`. */
  kind?: OptionRowKind | undefined;
  /** At the right end, before the mark, such as the current setting. */
  value?: ReactNode;
  /** Before the label, such as an icon or a logo. */
  lead?: ReactNode;
  /** Marks the row with a check. */
  selected?: boolean | undefined;
  /** A control on the row, such as a `Toggle`. The row itself then takes no press. */
  control?: ReactNode;
  /** Makes the row a link. */
  href?: string | undefined;
  /** The error colour, for a row such as "Sign out". */
  danger?: boolean | undefined;
  disabled?: boolean | undefined;
  /** Called on each press, also on the row that is already selected. */
  onPick?: (() => void) | undefined;
}

function Content({ label, value, lead, kind, selected }: Pick<OptionRowProps, 'label' | 'value' | 'lead' | 'kind' | 'selected'>): ReactNode {
  const k = useKitClass('option-row');
  return (
    <>
      {lead ? <span className={k('lead')}>{lead}</span> : null}
      <span className={k('label')}>{label}</span>
      {value ? <span className={k('value')}>{value}</span> : null}
      {kind === 'open' ? <ChevronRight className={k('mark', 'chevron')} aria-hidden="true" /> : null}
      {kind !== 'open' && selected ? <Check className={k('mark', 'tick')} aria-hidden="true" /> : null}
    </>
  );
}

/** One row of a list of options or settings: a radio, a button, a link or plain text, by its `kind`. */
export function OptionRow({ label, kind = 'choice', value, lead, selected, control, href, danger, disabled, onPick, className, ...rest }: OptionRowProps): ReactNode {
  const k = useKitClass('option-row');
  const name = useContext(RowsContext);
  const still = Boolean(control) || (kind === 'text' && href === undefined);
  const classes = cx(k('root', !still && 'live', danger && 'danger'), className);
  const content = <Content {...{ label, value, lead, kind, selected }} />;
  if (still) {
    return (
      <div {...rest} className={classes}>
        {content}
        {control ? <span className={k('control')}>{control}</span> : null}
      </div>
    );
  }
  if (href !== undefined) {
    return (
      <a {...rest} className={classes} aria-current={selected ? 'true' : undefined} onClick={disabled ? undefined : onPick} {...linkState({ href }, disabled)}>
        {content}
      </a>
    );
  }
  if (kind !== 'choice') {
    return (
      <button {...rest} type="button" className={classes} disabled={disabled} onClick={onPick}>
        {content}
      </button>
    );
  }
  // A click comes for the arrow keys too, and for a press on the row that is already selected.
  return (
    <label {...rest} className={classes}>
      <input type="radio" className={k('input')} name={name} checked={selected === true} disabled={disabled} onChange={() => undefined} onClick={onPick} />
      {content}
    </label>
  );
}
