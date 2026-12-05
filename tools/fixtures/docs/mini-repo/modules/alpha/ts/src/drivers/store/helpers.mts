/** Builds the key of a stored item. The store drivers share it. */
export function keyOf(prefix: string, key: string): string {
  return `${prefix}:${key}`;
}
