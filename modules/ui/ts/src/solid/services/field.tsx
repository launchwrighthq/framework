/** @jsxImportSource solid-js */
import CircleExclamationPoint from 'lucide-solid/icons/circle-exclamation-point';
import { createUniqueId, type JSX, Show, splitProps } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import { InfoTooltip } from './tooltip.tsx';
import '../../services/kit-css/field.css';

/** The attributes that `Field` gives its control. Spread them on the input. */
export interface FieldControlProps {
  id: string;
  'aria-describedby': string | undefined;
  'aria-invalid': 'true' | undefined;
}

/** The character counter of a field. */
export interface FieldCount {
  length: number;
  max: number;
  /** The counter as text, for another format. Default: `12/40`. */
  text?: string | undefined;
}

/** The parts around the control that `Field`, `Input`, `Textarea` and `NumberField` share. */
export interface FieldExtras {
  /** The text of an (i) tooltip after the label. */
  tip?: string | undefined;
  /** The accessible name of the (i) button. Default "More information". */
  tipLabel?: string | undefined;
  /** At the right end of the label row, such as a link or a small switch. */
  aside?: JSX.Element;
  /** Keeps the label for assistive technology only. */
  labelHidden?: boolean | undefined;
  /**
   * Keeps the 18 px line under the control when it has no message, so an error moves nothing. The
   * line is a live region (`aria-live="polite"`). Default: the line takes space only with a text.
   */
  reserveLine?: boolean | undefined;
}

export interface FieldProps extends FieldExtras {
  label: JSX.Element;
  hint?: string | undefined;
  /** An error message. It takes the place of the hint, sets `aria-invalid` and is announced. */
  error?: string | undefined;
  /** The counter at the right end of the line under the control. Over `max` it shows as an error. */
  count?: FieldCount | undefined;
  /** Takes the whole row of a two-column `FormSection`. */
  wide?: boolean | undefined;
  id?: string;
  class?: string;
  /** Renders the control with the attributes that link it to the label, the hint and the error. */
  children: (control: FieldControlProps) => JSX.Element;
}

/**
 * The attributes of the control of the field `id`. They are getters, so an error changes the
 * attributes of the control and does not build the control again.
 */
export function fieldControl(id: string, texts: { readonly hint?: string | undefined; readonly error?: string | undefined }): FieldControlProps {
  return {
    id,
    get 'aria-describedby'() {
      return texts.error ? `${id}-error` : texts.hint ? `${id}-hint` : undefined;
    },
    get 'aria-invalid'() {
      return texts.error ? ('true' as const) : undefined;
    },
  };
}

export interface FieldFrameProps extends Omit<FieldProps, 'children' | 'id' | 'class'> {
  /** The component whose classes the frame takes. */
  block: 'field' | 'input' | 'textarea';
  id: string;
  class?: string | undefined;
  children: JSX.Element;
}

function FieldLabel(props: FieldFrameProps): JSX.Element {
  const k = useKitClass(props.block);
  const part = useKitClass('field');
  const name = (): JSX.Element => (
    <label class={k('label', props.labelHidden && 'hidden')} for={props.id}>
      {props.label}
    </label>
  );
  return (
    <Show when={props.tip || props.aside} fallback={name()}>
      <div class={part('head')}>
        {name()}
        <Show when={props.tip}>{(tip) => <InfoTooltip text={tip()} {...(props.tipLabel === undefined ? {} : { label: props.tipLabel })} />}</Show>
        <Show when={props.aside}>
          <div class={part('aside')}>{props.aside}</div>
        </Show>
      </div>
    </Show>
  );
}

function FieldMessage(props: FieldFrameProps): JSX.Element {
  const k = useKitClass(props.block);
  const hint = (): JSX.Element => (
    <Show when={props.hint}>
      <p id={`${props.id}-hint`} class={k('hint')}>
        {props.hint}
      </p>
    </Show>
  );
  return (
    <Show when={props.error} fallback={hint()}>
      <p id={`${props.id}-error`} class={k('error')} role={props.reserveLine ? undefined : 'alert'}>
        <CircleExclamationPoint aria-hidden="true" />
        <span>{props.error}</span>
      </p>
    </Show>
  );
}

/** The label row over a control and the message line under it. The kit uses it; an app uses `Field`. */
export function FieldFrame(props: FieldFrameProps): JSX.Element {
  const k = useKitClass(props.block);
  const part = useKitClass('field');
  return (
    <div class={cx(k('root'), props.class)} data-wide={props.wide ? 'true' : undefined}>
      <FieldLabel {...props} />
      {props.children}
      <Show when={props.reserveLine || props.count !== undefined} fallback={<FieldMessage {...props} />}>
        <div class={part('foot')}>
          <div class={part('message')} aria-live={props.reserveLine ? 'polite' : undefined}>
            <FieldMessage {...props} />
          </div>
          <Show when={props.count}>
            {(count) => (
              <span class={part('count')} data-over={count().length > count().max ? 'true' : undefined}>
                {count().text ?? `${count().length}/${count().max}`}
              </span>
            )}
          </Show>
        </div>
      </Show>
    </div>
  );
}

/** A label, a hint and an error around any control, for a control that is not an `Input`. */
export function Field(props: FieldProps): JSX.Element {
  const [local, frame] = splitProps(props, ['id', 'children']);
  const id = local.id ?? createUniqueId();
  return (
    <FieldFrame {...frame} block="field" id={id}>
      {local.children(fieldControl(id, props))}
    </FieldFrame>
  );
}
