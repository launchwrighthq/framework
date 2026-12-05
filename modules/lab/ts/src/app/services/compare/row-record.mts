/** A row of a data run as an object: an object row as it is, any other value under `value`. */
export function asRow(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : { value };
}
