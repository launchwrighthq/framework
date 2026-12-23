// The controls of a story: one per prop that the Lab Kit props panel edits. A control is plain
// data, so the frame sends it to the Lab app as JSON.

interface ControlBase {
  /** One line for the props table. */
  about?: string;
  /** The type as the props table prints it. Default: the kind of the control. */
  type?: string;
  /** True for a control that sets up the sample and is no prop of the component. The code view leaves it out. */
  sample?: boolean;
}

export type Control =
  | (ControlBase & { kind: 'text'; default: string; multiline?: boolean })
  | (ControlBase & { kind: 'number'; default: number; min?: number; max?: number; step?: number })
  | (ControlBase & { kind: 'boolean'; default: boolean })
  | (ControlBase & { kind: 'select'; options: readonly string[]; default: string })
  | (ControlBase & { kind: 'multi'; options: readonly string[]; default: readonly string[] })
  | (ControlBase & { kind: 'color'; default: string })
  | (ControlBase & { kind: 'date'; default: string })
  | (ControlBase & { kind: 'json'; default: unknown })
  | (ControlBase & { kind: 'action'; name: string });

export type ControlKind = Control['kind'];
export type ControlOptions = ControlBase;

export const CONTROL_KINDS: readonly ControlKind[] = ['text', 'number', 'boolean', 'select', 'multi', 'color', 'date', 'json', 'action'];

export const text = (def: string, opts: ControlOptions & { multiline?: boolean } = {}): Control => ({ kind: 'text', default: def, ...opts });
export const number = (def: number, opts: ControlOptions & { min?: number; max?: number; step?: number } = {}): Control => ({ kind: 'number', default: def, ...opts });
export const boolean = (def: boolean, opts: ControlOptions = {}): Control => ({ kind: 'boolean', default: def, ...opts });
export const select = (options: readonly string[], def: string, opts: ControlOptions = {}): Control => ({ kind: 'select', options, default: def, ...opts });
export const multi = (options: readonly string[], def: readonly string[], opts: ControlOptions = {}): Control => ({ kind: 'multi', options, default: def, ...opts });
export const color = (def: string, opts: ControlOptions = {}): Control => ({ kind: 'color', default: def, ...opts });
/** A date as an ISO string: a day, or a UTC time with `T` and `Z`. */
export const date = (def: string, opts: ControlOptions = {}): Control => ({ kind: 'date', default: def, ...opts });
export const json = (def: unknown, opts: ControlOptions = {}): Control => ({ kind: 'json', default: def, ...opts });
/** A callback prop. The frame passes a function that logs each call under the props panel. */
export const action = (name: string, opts: ControlOptions = {}): Control => ({ kind: 'action', name, ...opts });

/** The value a control gives before an edit. An action has none: the frame makes its function. */
export function controlDefault(control: Control): unknown {
  return control.kind === 'action' ? undefined : control.default;
}

/** Why `value` does not fit `control`, or undefined when it fits. */
export function controlFault(control: Control, value: unknown): string | undefined {
  switch (control.kind) {
    case 'text':
    case 'color':
    case 'date':
      return typeof value === 'string' ? undefined : 'is not a string';
    case 'number':
      if (typeof value !== 'number' || Number.isNaN(value)) return 'is not a number';
      if (control.min !== undefined && value < control.min) return `is below the minimum ${control.min}`;
      if (control.max !== undefined && value > control.max) return `is above the maximum ${control.max}`;
      return undefined;
    case 'boolean':
      return typeof value === 'boolean' ? undefined : 'is not true or false';
    case 'select':
      return typeof value === 'string' && control.options.includes(value) ? undefined : `is not one of ${control.options.join(', ')}`;
    case 'multi':
      return Array.isArray(value) && value.every((v) => typeof v === 'string' && control.options.includes(v)) ? undefined : `holds a value outside ${control.options.join(', ')}`;
    case 'json':
    case 'action':
      return undefined;
  }
}
