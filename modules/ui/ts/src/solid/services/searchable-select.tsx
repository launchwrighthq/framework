/** @jsxImportSource solid-js */
import { type JSX, splitProps } from 'solid-js';
import type { OptionPage, OptionSearch } from '../../services/machines/option-source.mts';
import { flipValue } from '../../services/option-rows.mts';
import { PickField, type PickFieldBase, type SearchOption } from './pick-field.tsx';

export type { SearchOption } from './pick-field.tsx';

interface SearchableSelectBase extends PickFieldBase {
  /** The options. With `search`, the options that the list shows before the first answer. */
  options: readonly SearchOption[];
  /** Reads the options that match the typed text, in place of the filter of the list. */
  search?: OptionSearch<SearchOption>;
  /** The end of the list shows: read the next page. */
  onEndReached?: OptionPage<SearchOption>;
}

export interface SearchableSelectProps extends SearchableSelectBase {
  multiple?: false;
  /** The chosen value, or null. */
  value: string | null;
  onChange: (value: string) => void;
}

export interface SearchableSelectManyProps extends SearchableSelectBase {
  /** Takes several values, each one as a chip. A choice keeps the list open. */
  multiple: true;
  /** The chosen values, in the order of the choice. */
  value: readonly string[];
  onChange: (value: string[]) => void;
  /** How many chips the closed field shows, default 2. The others fold into one "+N" chip. */
  maxChips?: number;
}

/**
 * A field that opens a list with a search field (WAI-ARIA combobox pattern): typing filters the
 * options, the arrow keys move the active option, Enter chooses it, and Escape closes the list.
 * The closed field shows the label of the chosen option, or a chip for each one with `multiple`.
 */
export function SearchableSelect(props: SearchableSelectProps | SearchableSelectManyProps): JSX.Element {
  const [, rest] = splitProps(props, ['value', 'onChange']);
  const values = (): readonly string[] => {
    if (props.multiple) return props.value;
    return props.value === null ? [] : [props.value];
  };
  const pick = (option: string): void => (props.multiple ? props.onChange(flipValue(props.value, option)) : props.onChange(option));
  const clear = (): void => {
    if (props.multiple) props.onChange([]);
  };
  return <PickField {...rest} values={values()} onPick={pick} onClear={clear} />;
}
