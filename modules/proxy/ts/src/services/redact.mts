import { MASK } from '../drivers/proxy/contract.mts';

const URL_WITH_AUTH = /\b([a-z][a-z0-9+.-]*:\/\/)([^\s:@/]*):([^\s@/]*)@/gi;

/**
 * Replaces the password of every `scheme://user:password@host` in a text with `***`.
 * Use it for a URL or for any message that can hold one. The user name stays.
 */
export function redactUrl(text: string): string {
  return text.replace(URL_WITH_AUTH, (_all, scheme: string, user: string, pass: string) =>
    pass === '' ? `${scheme}${user}:@` : `${scheme}${user}:${MASK}@`,
  );
}

/**
 * Removes secrets from a text: each URL password, and each given secret value, raw and
 * URL-encoded, becomes `***`. Secrets shorter than 3 characters are not replaced.
 */
export function scrub(text: string, secrets: ReadonlyArray<string | undefined> = []): string {
  let out = redactUrl(text);
  for (const s of secrets) {
    if (s === undefined || s.length < 3) continue;
    for (const form of new Set([s, encodeURIComponent(s)])) out = out.split(form).join(MASK);
  }
  return out;
}
