// The outside effects of the tailnet verbs on this machine: the administrator command, a program
// run to its end, and the probe of a held port.
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import type { HookRunner } from './lan-access.mts';
import { connectProbe, holderLookup, holderPid, type PortProbe } from './local-access.mts';
import type { Platform } from './platform.mts';
import type { AdminStepRunner, TailnetDeps } from './tailnet.mts';
import type { TailnetHost } from './tailnet-host.mts';

/** Runs the administrator command with the terminal of the caller, so `sudo` or the UAC prompt can ask there. */
export const adminRunner: AdminStepRunner = (file, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(file, args, { stdio: 'inherit' });
    child.once('error', (cause) => reject(new LaunchwrightError('dev.tailnet.admin', `Cannot start ${file} for the administrator step.`, { cause, context: { file } })));
    child.once('exit', (code) => resolve(code ?? 1));
  });

/** Runs a program to its end and gives its exit code with its output. Rejects when the program does not start. */
export const programRunner: HookRunner = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true }, (error, stdout, stderr) => {
      const output = `${stdout}${stderr}`;
      if (error === null) resolve({ code: 0, output });
      else if (typeof error.code === 'number') resolve({ code: error.code, output });
      else reject(error);
    });
  });

/** The probe of this machine: a connect says if a program listens, and the lookup tool of the platform gives its pid when it can. */
export function portProbe(platform: Platform, run: HookRunner): PortProbe {
  return connectProbe(async (address, port) => {
    const lookup = holderLookup(platform, port);
    try {
      const result = await run(lookup.file, lookup.args);
      return result.code === 0 ? holderPid(platform, result.output, address, port) : undefined;
    } catch (cause) {
      // A machine without the lookup tool still names the address and the port.
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw new LaunchwrightError('dev.tailnet.probe', `Cannot run ${lookup.file} to find the program on port ${port}.`, { cause, context: { port } });
    }
  });
}

/** The outside effects of the tailnet verbs on the machine of `host`. */
export function systemTailnetDeps(host: TailnetHost): TailnetDeps {
  return { host, admin: adminRunner, run: programRunner, probe: portProbe(host.platform, programRunner), exists: existsSync, readText: readTextOrNull };
}
