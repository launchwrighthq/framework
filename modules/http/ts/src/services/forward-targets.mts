// The reader of the forward targets that `lw dev` and a deploy target give each node process
// at start. A module reads no env, so the project config calls it.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { FORWARD_TARGET } from './routes.mts';

/** The variable that holds the JSON of `http.forward.targets`. `lw dev` and the deploy module set it. */
export const FORWARD_TARGETS_ENV = 'LW_HTTP_FORWARD_TARGETS';

/**
 * The text that the env probe of `lw apps contract` gives for a declared env key: a number between
 * two NUL characters. A real value of the variable never holds a NUL.
 */
const PROBE_MARKER = /^\u0000lw-env-\d+\u0000$/;

/** True for an `http` or `https` URL with no path, query or fragment, such as `http://admin:8000`. */
export function isBaseUrl(v: string): boolean {
  if (!URL.canParse(v)) return false;
  const url = new URL(v);
  return (url.protocol === 'http:' || url.protocol === 'https:') && url.pathname === '/' && url.search === '' && url.hash === '' && url.username === '';
}

function refuse(message: string, options: { cause?: unknown; context?: Record<string, unknown> } = {}): LaunchwrightError {
  return new LaunchwrightError('http.forward.targets', `${FORWARD_TARGETS_ENV} ${message}`, options);
}

/**
 * The map `<app>.<process>` to base URL in `env[FORWARD_TARGETS_ENV]`, for `http.forward.targets`.
 * An unset or blank variable gives `{}`, and so does the marker of the `lw apps contract` probe,
 * which loads the config with no value. Throws `http.forward.targets` for text that is not a JSON
 * object, or for an entry with a bad name or a bad URL. The message names the entry, never a value.
 */
export function forwardTargets(env: Record<string, string | undefined>): Record<string, string> {
  const text = env[FORWARD_TARGETS_ENV];
  if (text === undefined || text.trim() === '' || PROBE_MARKER.test(text)) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    throw refuse('is not valid JSON.', { cause });
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw refuse('must be a JSON object that maps <app>.<process> to a base URL.');
  const out: Record<string, string> = {};
  for (const [target, url] of Object.entries(parsed)) {
    if (!FORWARD_TARGET.test(target)) throw refuse(`has the entry "${target}", which is not <app>.<process>.`, { context: { target } });
    if (typeof url !== 'string' || !isBaseUrl(url)) throw refuse(`entry "${target}" must be an http or https URL with no path, such as http://admin:8000.`, { context: { target } });
    out[target] = url;
  }
  return out;
}
