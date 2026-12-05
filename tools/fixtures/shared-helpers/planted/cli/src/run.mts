// A planted inline messageOf body in CLI source.

export function failure(e: unknown): string {
  return `failed: ${e instanceof Error ? e.message : String(e)}`;
}
