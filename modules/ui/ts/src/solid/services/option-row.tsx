/** @jsxImportSource solid-js */
import Check from 'lucide-solid/icons/check';
import ChevronRight from 'lucide-solid/icons/chevron-right';
import { children, createContext, createUniqueId, type JSX, Match, Show, splitProps, Switch, useContext } from 'solid-js';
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
  children?: JSX.Element;
  class?: string | undefined;
}

/** A framed list of `OptionRow`s. */
export function OptionRows(props: OptionRowsProps): JSX.Element {
  const k = useKitClass('option-row');
  return (
    <div role={props.kind === 'choice' ? 'radiogroup' : 'group'} aria-label={props.label} class={cx(k('list'), props.class)}>
      <RowsContext.Provider value={createUniqueId()}>{props.children}</RowsContext.Provider>
    </div>
  );
}

/** `choice` picks one of a set, `open` leads to more, `action` does something, and `text` only states a fact. */
export type OptionRowKind = 'choice' | 'open' | 'action' | 'text';

export interface OptionRowProps extends Omit<JSX.HTMLAttributes<HTMLElement>, 'children' | 'onClick'> {
  label: JSX.Element;
  /** Default `choice`. A row with a `control` is always `text`. */
  kind?: OptionRowKind | undefined;
  /** At the right end, before the mark, such as the current setting. */
  value?: JSX.Element;
  /** Before the label, such as an icon or a logo. */
  lead?: JSX.Element;
  /** Marks the row with a check. */
  selected?: boolean | undefined;
  /** A control on the row, such as a `Toggle`. The row itself then takes no press. */
  control?: JSX.Element;
  /** Makes the row a link. */
  href?: string | undefined;
  /** The error colour, for a row such as "Sign out". */
  danger?: boolean | undefined;
  disabled?: boolean | undefined;
  /** Called on each press, also on the row that is already selected. */
  onPick?: (() => void) | undefined;
}

function Content(props: Pick<OptionRowProps, 'label' | 'value' | 'lead' | 'kind' | 'selected'>): JSX.Element {
  const k = useKitClass('option-row');
  return (
    <>
      <Show when={props.lead}>{(lead) => <span class={k('lead')}>{lead()}</span>}</Show>
      <span class={k('label')}>{props.label}</span>
      <Show when={props.value}>{(value) => <span class={k('value')}>{value()}</span>}</Show>
      <Switch>
        <Match when={props.kind === 'open'}>
          <ChevronRight class={k('mark', 'chevron')} aria-hidden="true" />
        </Match>
        <Match when={props.selected}>
          <Check class={k('mark', 'tick')} aria-hidden="true" />
        </Match>
      </Switch>
    </>
  );
}

/** One row of a list of options or settings: a radio, a button, a link or plain text, by its `kind`. */
export function OptionRow(props: OptionRowProps): JSX.Element {
  const k = useKitClass('option-row');
  const name = useContext(RowsContext);
  const [face, local, rest] = splitProps(props, ['label', 'value', 'lead', 'kind', 'selected'], ['control', 'href', 'danger', 'disabled', 'onPick', 'class']);
  const control = children(() => local.control);
  const kind = (): OptionRowKind => face.kind ?? 'choice';
  const still = (): boolean => Boolean(control()) || (kind() === 'text' && local.href === undefined);
  const classes = (): string => cx(k('root', !still() && 'live', local.danger && 'danger'), local.class);
  const pick = (): void => local.onPick?.();
  // A click comes for the arrow keys too, and for a press on the row that is already selected.
  return (
    <Switch
      fallback={
        <label {...(rest as JSX.LabelHTMLAttributes<HTMLLabelElement>)} class={classes()}>
          <input type="radio" class={k('input')} name={name} checked={face.selected === true} disabled={local.disabled} onClick={pick} />
          <Content {...face} />
        </label>
      }
    >
      <Match when={still()}>
        <div {...(rest as JSX.HTMLAttributes<HTMLDivElement>)} class={classes()}>
          <Content {...face} />
          <Show when={control()}>
            <span class={k('control')}>{control()}</span>
          </Show>
        </div>
      </Match>
      <Match when={local.href}>
        {(href) => (
          <a
            {...(rest as JSX.AnchorHTMLAttributes<HTMLAnchorElement>)}
            {...linkState({ href: href() }, local.disabled)}
            class={classes()}
            aria-current={face.selected ? 'true' : undefined}
            onClick={() => {
              if (!local.disabled) pick();
            }}
          >
            <Content {...face} />
          </a>
        )}
      </Match>
      <Match when={kind() !== 'choice'}>
        <button {...(rest as JSX.ButtonHTMLAttributes<HTMLButtonElement>)} type="button" class={classes()} disabled={local.disabled} onClick={pick}>
          <Content {...face} />
        </button>
      </Match>
    </Switch>
  );
}
