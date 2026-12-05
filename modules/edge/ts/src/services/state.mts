// Desired state and current state of a capability, and the diff between them.
//
// Each capability turns its settings into an `EdgeState`: a flat map from a resource key (for
// example `record A www.example.com`) to the neutral value of that resource. A driver reads the
// provider's current value of each key. A key that the provider does not have is absent. The
// diff never deletes: a resource that the desired state does not name is left as it is.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Resource key to its neutral value. */
export type EdgeState = Record<string, Json>;

export interface EdgeChange {
  key: string;
  action: 'create' | 'update';
  /** The current value. Absent for `create`. */
  from?: Json;
  to: Json;
}

/** JSON with sorted object keys, so two equal values give the same text. */
export function canonical(value: Json | undefined): string {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonical(v)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
}

/** The changes that make `current` equal to `desired` for each key of `desired`, in key order. */
export function diffState(desired: EdgeState, current: EdgeState): EdgeChange[] {
  const changes: EdgeChange[] = [];
  for (const key of Object.keys(desired).sort()) {
    const to = desired[key] as Json;
    const from = Object.hasOwn(current, key) ? current[key] : undefined;
    if (from === undefined) changes.push({ key, action: 'create', to });
    else if (canonical(from) !== canonical(to)) changes.push({ key, action: 'update', from, to });
  }
  return changes;
}

/** The text of a value for a plan line. */
export function showValue(value: Json | undefined): string {
  return value === undefined ? '(none)' : canonical(value);
}
