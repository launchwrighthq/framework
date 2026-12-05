// The kernel holds the one definition of each shared helper, so the guard skips it.
export function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
