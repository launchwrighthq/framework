/** @jsxImportSource solid-js */
import { type JSX, splitProps } from 'solid-js';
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
export function MultiSelect(props: MultiSelectProps): JSX.Element {
  const k = useKitClass('multi-select');
  const words = useKitText();
  const [local, rest] = splitProps(props, ['value', 'onChange', 'class', 'placeholder']);
  const flip = (option: string): void => {
    const next = flipValue(local.value, option);
    local.onChange(rest.options.map((o) => o.value).filter((v) => next.includes(v)));
  };
  return (
    <PickField
      {...rest}
      multiple
      boxes
      class={cx(k('root'), local.class)}
      listClass={k('list')}
      optionClass={() => k('option')}
      placeholder={local.placeholder ?? words.any}
      values={local.value}
      onPick={flip}
      onClear={() => local.onChange([])}
    />
  );
}
