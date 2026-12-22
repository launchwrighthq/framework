// The rows of an option list, which the three selects share: the groups, the "any" row and the picks. No DOM.

/** The parts of an option that the list logic reads. */
export interface OptionRow {
  value: string;
  label: string;
  disabled?: boolean;
  /** The heading above the option. A run of options with one group shares one heading. */
  group?: string;
}

/** A run of rows under one heading. `from` is the index of its first row in the whole list. */
export interface OptionSection<O> {
  heading: string | undefined;
  from: number;
  rows: O[];
}

/** Splits `options` into runs of one group. With `anyRow`, the first option stands alone. */
export function optionSections<O extends OptionRow>(options: readonly O[], { anyRow = false }: { anyRow?: boolean | undefined } = {}): OptionSection<O>[] {
  const out: OptionSection<O>[] = [];
  options.forEach((option, index) => {
    const last = out.at(-1);
    const alone = anyRow && index === 1;
    if (last === undefined || alone || last.heading !== option.group) out.push({ heading: option.group, from: index, rows: [option] });
    else last.rows.push(option);
  });
  return out;
}

/** `values` without `value` when it is there, else with it at the end. */
export function flipValue(values: readonly string[], value: string): string[] {
  return values.includes(value) ? values.filter((v) => v !== value) : [...values, value];
}

/** The indexes of the options that a key or a click can choose. */
export function enabledRows(options: readonly OptionRow[]): number[] {
  return options.flatMap((option, index) => (option.disabled ? [] : [index]));
}
