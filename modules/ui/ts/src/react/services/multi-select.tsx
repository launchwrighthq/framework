/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { flipValue } from '../../services/option-rows.mts';
import { cx, useKitClass, useKitText } from './context.tsx';
import { PickField, type PickFieldBase, type SearchOption } from './pick-field.tsx';
import '../../services/kit-css/multi-select.css';

export interface MultiSelectProps extends PickFieldBase {
  options: readonly SearchOption[];
  value: readonly string[];
  /** Gets the chosen values in the order of the options. */
  onChange: (value: string[]) => void;
  /** How many chips the closed field shows, default 2. The others fold into one "+N" chip. */
  maxChips?: number;
}

/** A filter of several values: a field of chips that opens a list of check boxes with a search field. */
export function MultiSelect({ options, value, onChange, className, placeholder, ...rest }: MultiSelectProps): ReactNode {
  const k = useKitClass('multi-select');
  const words = useKitText();
  const flip = (option: string): void => {
    const next = flipValue(value, option);
    onChange(options.map((o) => o.value).filter((v) => next.includes(v)));
  };
  return (
    <PickField
      {...rest}
      multiple
      boxes
      className={cx(k('root'), className)}
      listClass={k('list')}
      optionClass={() => k('option')}
      placeholder={placeholder ?? words.any}
      options={options}
      values={value}
      onPick={flip}
      onClear={() => onChange([])}
    />
  );
}
