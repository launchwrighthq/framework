/** @jsxImportSource solid-js */
import Minus from 'lucide-solid/icons/minus';
import Plus from 'lucide-solid/icons/plus';
import { type JSX, Show, splitProps } from 'solid-js';
import { canStep, numberInputMode, type StepLimits, stepNumber, stepOfKey } from '../../services/number-step.mts';
import { cx, useKitClass } from './context.tsx';
import { Field, type FieldExtras } from './field.tsx';
import '../../services/kit-css/number-field.css';

export interface NumberFieldProps extends FieldExtras {
  label: JSX.Element;
  value: string;
  onChange: (value: string) => void;
  min?: number | undefined;
  max?: number | undefined;
  step?: number | undefined;
  /** The unit after the control, such as `days`. */
  suffix?: string | undefined;
  placeholder?: string | undefined;
  hint?: string | undefined;
  /** An error message. It sets `aria-invalid` and is announced. */
  error?: string | undefined;
  /** The accessible name of the minus button. Default "Decrease". */
  decreaseLabel?: string | undefined;
  /** The accessible name of the plus button. Default "Increase". */
  increaseLabel?: string | undefined;
  /** The `name` of the input in a form. */
  name?: string | undefined;
  id?: string | undefined;
  disabled?: boolean | undefined;
  class?: string | undefined;
}

/**
 * A number input between two step buttons. The arrow keys step by `step`, and Page Up and Page
 * Down by 10 steps. The value is the text as typed, so an empty or half-typed value stays.
 */
export function NumberField(props: NumberFieldProps): JSX.Element {
  const k = useKitClass('number-field');
  const [local, field] = splitProps(props, ['value', 'onChange', 'min', 'max', 'step', 'suffix', 'placeholder', 'decreaseLabel', 'increaseLabel', 'name', 'id', 'disabled', 'class']);
  const limits = (): StepLimits => ({ min: local.min, max: local.max, step: local.step });
  const StepButton = (button: { direction: 1 | -1; label: string; children: JSX.Element }): JSX.Element => (
    <button
      type="button"
      class={k('step')}
      aria-label={button.label}
      // The keyboard steps with the arrow keys, so a button adds no Tab stop.
      tabIndex={-1}
      disabled={local.disabled === true || !canStep(local.value, button.direction, limits())}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => local.onChange(stepNumber(local.value, button.direction, limits()))}
    >
      {button.children}
    </button>
  );
  const onKeyDown = (event: KeyboardEvent): void => {
    const next = stepOfKey(event.key, local.value, limits());
    if (next === undefined) return;
    event.preventDefault();
    if (next !== local.value) local.onChange(next);
  };
  return (
    <Field {...field} {...(local.id === undefined ? {} : { id: local.id })} class={cx(k('root'), local.class)}>
      {(control) => (
        <span class={k('control')}>
          <span class={k('box')}>
            <StepButton direction={-1} label={local.decreaseLabel ?? 'Decrease'}>
              <Minus aria-hidden="true" />
            </StepButton>
            <input
              id={control.id}
              aria-invalid={control['aria-invalid']}
              aria-describedby={cx(control['aria-describedby'], local.suffix && `${control.id}-unit`) || undefined}
              type="number"
              inputMode={numberInputMode(limits())}
              class={k('field')}
              name={local.name}
              min={local.min}
              max={local.max}
              step={local.step}
              value={local.value}
              placeholder={local.placeholder}
              disabled={local.disabled}
              onInput={(event) => local.onChange(event.currentTarget.value)}
              onKeyDown={onKeyDown}
            />
            <StepButton direction={1} label={local.increaseLabel ?? 'Increase'}>
              <Plus aria-hidden="true" />
            </StepButton>
          </span>
          <Show when={local.suffix}>
            <span id={`${control.id}-unit`} class={k('suffix')}>
              {local.suffix}
            </span>
          </Show>
        </span>
      )}
    </Field>
  );
}
