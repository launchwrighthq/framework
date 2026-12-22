// The placeholder of an env value. `lw apps contract` evaluates the config with one marker per env
// key, so no value reaches the contract. Config code that parses an env value tests for it first.

/** One marker anywhere in a text. Group 1 is the number of the env key. */
export const ENV_MARKER = /\u0000lw-env-(\d+)\u0000/;

/** The marker of env key number `i`. Digits only, so a lower-casing step keeps it. */
export function envMarker(i: number): string {
  return `\u0000lw-env-${i}\u0000`;
}

/** True when `text` holds a marker: the value of the env key is not known. */
export function holdsEnvMarker(text: string): boolean {
  return ENV_MARKER.test(text);
}
