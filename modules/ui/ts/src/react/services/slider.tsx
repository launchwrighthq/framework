/** @jsxImportSource react */
import { type ReactNode, useId } from 'react';
import { sliderShare } from '../../services/slider-share.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/slider.css';

export interface SliderProps {
  label: ReactNode;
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
  minLabel?: ReactNode;
  maxLabel?: ReactNode;
  /** Keeps the label for assistive technology only. */
  labelHidden?: boolean | undefined;
  disabled?: boolean | undefined;
  name?: string | undefined;
  id?: string | undefined;
  className?: string | undefined;
}

/** A native range input with its label and its value. The arrow keys, Page Up, Page Down, Home and End move it. */
export function Slider({ label, value, onChange, min = 0, max = 100, step, format, minLabel, maxLabel, labelHidden, disabled, name, id, className }: SliderProps): ReactNode {
  const k = useKitClass('slider');
  const auto = useId();
  const fieldId = id ?? auto;
  const text = format === undefined ? String(value) : format(value);
  return (
    <div className={cx(k('root'), className)}>
      <div className={k('head')}>
        <label className={k('label', labelHidden && 'hidden')} htmlFor={fieldId}>
          {label}
        </label>
        <span className={k('value')} aria-hidden="true">
          {text}
        </span>
      </div>
      <div className={k('track')}>
        <span className={k('fill')} aria-hidden="true" style={{ width: `${sliderShare(value, min, max) * 100}%` }} />
        <input
          id={fieldId}
          type="range"
          className={k('field')}
          name={name}
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-valuetext={format === undefined ? undefined : text}
          onChange={(event) => onChange(event.target.valueAsNumber)}
        />
      </div>
      {minLabel || maxLabel ? (
        <div className={k('scale')}>
          <span>{minLabel}</span>
          <span>{maxLabel}</span>
        </div>
      ) : null}
    </div>
  );
}
