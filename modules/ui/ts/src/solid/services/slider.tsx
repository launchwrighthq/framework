/** @jsxImportSource solid-js */
import { createUniqueId, type JSX, Show } from 'solid-js';
import { sliderShare } from '../../services/slider-share.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/slider.css';

export interface SliderProps {
  label: JSX.Element;
  value: number;
  onChange: (value: number) => void;
  /** Default 0. */
  min?: number | undefined;
  /** Default 100. */
  max?: number | undefined;
  /** Default 1. */
  step?: number | undefined;
  /** Writes the value, on screen and for assistive technology. Default: the number. */
  format?: ((value: number) => string) | undefined;
  /** The text under each end. Without both there is no line under the slider. */
  minLabel?: JSX.Element;
  maxLabel?: JSX.Element;
  /** Keeps the label for assistive technology only. */
  labelHidden?: boolean | undefined;
  disabled?: boolean | undefined;
  name?: string | undefined;
  id?: string | undefined;
  class?: string | undefined;
}

/** A native range input with its label and its value. The arrow keys, Page Up, Page Down, Home and End move it. */
export function Slider(props: SliderProps): JSX.Element {
  const k = useKitClass('slider');
  const auto = createUniqueId();
  const id = (): string => props.id ?? auto;
  const min = (): number => props.min ?? 0;
  const max = (): number => props.max ?? 100;
  const text = (): string => (props.format === undefined ? String(props.value) : props.format(props.value));
  return (
    <div class={cx(k('root'), props.class)}>
      <div class={k('head')}>
        <label class={k('label', props.labelHidden && 'hidden')} for={id()}>
          {props.label}
        </label>
        <span class={k('value')} aria-hidden="true">
          {text()}
        </span>
      </div>
      <div class={k('track')}>
        <span class={k('fill')} aria-hidden="true" style={{ width: `${sliderShare(props.value, min(), max()) * 100}%` }} />
        <input
          id={id()}
          type="range"
          class={k('field')}
          name={props.name}
          min={min()}
          max={max()}
          step={props.step}
          value={props.value}
          disabled={props.disabled}
          aria-valuetext={props.format === undefined ? undefined : text()}
          onInput={(event) => {
            props.onChange(event.currentTarget.valueAsNumber);
            // A value that the parent refuses changes no prop, so the input takes the prop by hand.
            event.currentTarget.value = String(props.value);
          }}
        />
      </div>
      <Show when={props.minLabel || props.maxLabel}>
        <div class={k('scale')}>
          <span>{props.minLabel}</span>
          <span>{props.maxLabel}</span>
        </div>
      </Show>
    </div>
  );
}
