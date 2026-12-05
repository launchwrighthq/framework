// Planted test helper of the error-types guard: a plain throw that the guard skips.
export function expectOk(ok: boolean): void {
  if (!ok) throw new Error('expected ok');
}
