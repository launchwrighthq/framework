// `lw test --live <provider> --record`: a live test takes its `fetch` from
// `liveRecorder`. With `LW_TEST_RECORD_HTTP=1` the recorder keeps each exchange and `save` writes
// the redacted file `fixtures/http/<provider>/<case>.json`. Without it, `fetch` is the real one.
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { recordExchanges, redactRecording, type Secret, secretsFromEnvToml, writeRecording } from './http-record.mts';
import { liveEnvValues } from './live.mts';

export interface LiveRecorderOptions {
  /** The folder that holds `fixtures/` and `env.toml`: the module or the project root. */
  root: string;
  /**
   * The live keys of the provider: the keys that the live test reads with `liveEnv`. The recorder
   * redacts the value of each, whether or not `env.toml` marks the key secret.
   */
  keys: readonly string[];
  /** `LW_TEST_RECORD_HTTP`, `LW_TEST_LIVE_ENV` and more secret values come from here. Default: the process env. */
  env?: Record<string, string | undefined>;
  /** The folder where the search for the live env file starts, as in `liveEnv`. Default: the working folder. */
  from?: string;
  /** The real fetch. Default: `globalThis.fetch`. */
  fetch?: typeof fetch;
  clock?: Clock;
}

export interface LiveRecorder {
  fetch: typeof fetch;
  /** Writes the recording and returns its path, or returns null when the run does not record. */
  save(): Promise<string | null>;
}

/**
 * The values that a recording must not hold: each live key of `keys` from the live env file that
 * `liveEnv` reads, then each key that `env.toml` marks secret, from that file or from `env`. The
 * worker env holds no provider key. When the live env file is missing or has no value
 * for a live key, nothing can be redacted, so the recording is refused.
 */
async function recordSecrets(opts: LiveRecorderOptions, env: Record<string, string | undefined>): Promise<Secret[]> {
  const { file, values } = liveEnvValues({ from: opts.from, env });
  const missing = opts.keys.filter((key) => !values.has(key));
  if (file === null || missing.length > 0) {
    const where = file === null ? 'no live env file is found' : `${file} has no value for ${missing.join(', ')}`;
    throw new LaunchwrightError('testing.http', `The live keys are ${opts.keys.join(', ')}, and ${where}, so nothing can be redacted. Nothing was written. Set LW_TEST_LIVE_ENV to the key file of the live test.`, {
      context: { file, keys: opts.keys, missing },
    });
  }
  const secrets = new Map(opts.keys.map((key) => [key, values.get(key) as string]));
  const envToml = join(opts.root, 'env.toml');
  if (existsSync(envToml)) {
    for (const { key, value } of await secretsFromEnvToml(envToml, { ...env, ...Object.fromEntries(values) })) {
      if (!secrets.has(key)) secrets.set(key, value);
    }
  }
  return [...secrets].map(([key, value]) => ({ key, value }));
}

/** The `fetch` of a live test for `provider`, and the recording of case `name` when `lw test --record` runs. */
export function liveRecorder(provider: string, name: string, opts: LiveRecorderOptions): LiveRecorder {
  const env = opts.env ?? process.env;
  const inner = opts.fetch ?? globalThis.fetch;
  if (env.LW_TEST_RECORD_HTTP !== '1') return { fetch: inner, save: async () => null };
  const recorder = recordExchanges(provider, inner, opts.clock ?? systemClock);
  return {
    fetch: recorder.fetch,
    async save() {
      const secrets = await recordSecrets(opts, env);
      const dir = join(opts.root, 'fixtures', 'http', provider);
      await mkdir(dir, { recursive: true });
      const file = join(dir, `${name}.json`);
      await writeRecording(file, redactRecording(recorder.recording(), secrets), secrets);
      return file;
    },
  };
}
