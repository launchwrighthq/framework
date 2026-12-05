import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type EngineRunner, type EnvCommandOptions, envCommand } from '../../src/commands/env.command.mts';

/** An env engine that records each call and gives back `result`. */
export function fakeEngine(result: Awaited<ReturnType<EngineRunner>>): EngineRunner & { calls: Array<{ args: string[]; input: string | undefined }> } {
  const calls: Array<{ args: string[]; input: string | undefined }> = [];
  const engine = async (args: string[], input?: string): Promise<Awaited<ReturnType<EngineRunner>>> => {
    calls.push({ args, input });
    return result;
  };
  return Object.assign(engine, { calls });
}

/** The env.toml of the `lw env` store tests. */
export const REGISTRY = `
[keys.APP_URL]
type = "url"
secret = false
required = true
block = "App"
summary = "Public URL"

[keys.API_TOKEN]
type = "string"
secret = true
block = "App"
apps = ["api"]
summary = "Upstream token"

[keys.MAILGUN_API_KEY]
type = "string"
secret = true
block = "Mailgun"
apps = ["api"]
summary = "Mailgun key"

[keys.WORKERS]
type = "int"
secret = false
block = "Queue"
summary = "Worker count"

[environments.local]
WORKERS = "2"
`;

export const TOKEN = 'tok-value-never-printed';
export const MAIL_KEY = 'mail value with spaces';

/** A project folder with the test env.toml and `files`. */
export function project(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'lw-env-store-'));
  writeFileSync(join(dir, 'env.toml'), REGISTRY);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

/** Runs `lw env` in `cwd` and keeps its output lines. */
export async function run(args: string[], cwd: string, extra: Partial<EnvCommandOptions> = {}): Promise<{ code: number; out: string[]; err: string[]; all: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await envCommand.run(args, { cwd, out: (line) => out.push(line), err: (line) => err.push(line), ...extra });
  return { code, out, err, all: [...out, ...err].join('\n') };
}

export const LOCAL = `# App\nAPP_URL=http://localhost:3000\nAPI_TOKEN=${TOKEN}\n\n# Mailgun\nMAILGUN_API_KEY='${MAIL_KEY}'\n`;
