// The host-script runner of a node over SSH, shared by the compose-ssh and ssh-nodes targets.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { HostScriptRequest, ScriptEnvPart } from '../drivers/step/host-script.mts';
import { pathExists } from './node-files.mts';
import { lastLines, shq, type SshSession, writeRemote } from './ssh.mts';

/** The values of the target placeholders of a host-script env, such as `dir` and `release`, read once per node. */
export type ScriptPlaceholders = () => Promise<Readonly<Record<string, string>>>;

/**
 * The `env NAME='value' ` prefix of a host script. A text part stays as it is, and a placeholder
 * part gets its value from `placeholders` (an unknown name gives empty text). Empty when the
 * request sets no variable, and then `placeholders` does not run.
 */
async function scriptEnv(env: Readonly<Record<string, readonly ScriptEnvPart[]>>, placeholders: ScriptPlaceholders): Promise<string> {
  if (Object.keys(env).length === 0) return '';
  const values = await placeholders();
  const text = (parts: readonly ScriptEnvPart[]): string => parts.map((p) => (typeof p === 'string' ? p : (values[p.placeholder] ?? ''))).join('');
  return `env ${Object.entries(env).map(([k, v]) => `${k}=${shq(text(v))}`).join(' ')} `;
}

/**
 * Copies the files of a host-script request to `req.dir` (mode 0644) and runs each script in
 * order with `bash` in that folder, with `sudo -n` when the script asks for it. A script with
 * `creates` runs only when that path is absent on the node, and else gives the line
 * `skip ./<name>, <path> exists`. It calls `req.onScript` before and after each script that
 * runs. It returns the output lines. A non-zero exit throws
 * `deploy.step.host-script` and stops the node.
 */
export async function runNodeScripts(session: SshSession, node: string, req: HostScriptRequest, placeholders: ScriptPlaceholders): Promise<string[]> {
  const folders = [...new Set([req.dir, ...req.files.map((f) => `${req.dir}/${f.name}`.replace(/\/[^/]*$/, ''))])];
  const mkdir = await session.exec(`mkdir -p ${folders.map(shq).join(' ')}`);
  if (mkdir.code !== 0) {
    throw new LaunchwrightError('deploy.ssh.command', `${node}: mkdir failed (exit ${mkdir.code}): ${lastLines(mkdir.stderr)}`, { context: { node, what: 'mkdir', code: mkdir.code } });
  }
  for (const f of req.files) await writeRemote(session, `${req.dir}/${f.name}`, f.content, node, '022');
  const vars = await scriptEnv(req.env, placeholders);
  const out: string[] = [];
  for (const [i, r] of req.runs.entries()) {
    if (r.creates !== undefined && (await pathExists(session, node, r.creates, { sudo: r.sudo }))) {
      out.push(`skip ./${r.name}, ${r.creates} exists`);
      continue;
    }
    req.onScript?.(i, 'run');
    const argv = [`./${r.name}`, ...r.args].map(shq).join(' ');
    const res = await session.exec(`cd ${shq(req.dir)} && ${r.sudo ? 'sudo -n ' : ''}${vars}bash ${argv}`);
    out.push(...[...res.stdout.split('\n'), ...res.stderr.split('\n')].filter((l) => l.trim() !== ''));
    if (res.code !== 0) {
      throw new LaunchwrightError('deploy.step.host-script', `${node}: ${r.name} exited ${res.code}: ${lastLines(res.stderr)}`, { context: { node, script: r.name, code: res.code } });
    }
    req.onScript?.(i, 'done');
  }
  return out;
}
