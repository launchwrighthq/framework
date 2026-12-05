// The sleep lock of `lw dev`: while a surface rents machines, a child process keeps this machine
// awake, so a lid close or an idle timer cannot strand a paid rental. The lock goes when the last
// surface hands over its rentals (removes its rent mark) or the run ends.
import { spawn } from 'node:child_process';
import type { HostFacts } from './host.mts';
import { isWsl } from './host.mts';

/** The part of a child process that the lock uses. */
export interface LockProcess {
  kill(signal?: NodeJS.Signals): boolean;
  once(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  once(event: 'error', listener: (error: Error) => void): unknown;
}

/** Starts the command that holds the lock. Tests give a fake. */
export type LockSpawner = (cmd: string, args: string[]) => LockProcess;

// No timeout: the lock command holds the lock while it runs, and `release` ends it.
export const spawnLock: LockSpawner = (cmd, args) => spawn(cmd, args, { stdio: 'ignore' });

/** ES_CONTINUOUS | ES_SYSTEM_REQUIRED of `SetThreadExecutionState`: the Windows host stays awake while the thread lives. */
const WINDOWS_AWAKE = [
  "$s='[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);';",
  '$t=Add-Type -MemberDefinition $s -Name Awake -Namespace Lw -PassThru;',
  '[void]$t::SetThreadExecutionState([uint32]2147483649);',
  'while ($true) { Start-Sleep -Seconds 60 }',
].join(' ');

/**
 * The command that keeps the machine awake while it runs: `systemd-inhibit` on Linux,
 * `caffeinate` on macOS, and `powershell.exe` on the Windows host under WSL (the Linux side
 * cannot stop the host from sleeping). Null on another platform.
 */
export function inhibitCommand(host: HostFacts, why: string): [string, string[]] | null {
  if (isWsl(host)) return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_AWAKE]];
  if (host.platform === 'linux') return ['systemd-inhibit', ['--what=sleep:idle', '--who=lw dev', `--why=${why}`, '--mode=block', 'sleep', 'infinity']];
  if (host.platform === 'darwin') return ['caffeinate', ['-i', '-s']];
  return null;
}

export interface SleepLockOptions {
  host: HostFacts;
  spawn?: LockSpawner;
  log: (line: string) => void;
}

/**
 * Holds the lock while `update` gets a surface that rents. When the command cannot start or
 * exits by itself, the lock logs one warning and does not try again in this run.
 */
export class SleepLock {
  private child: LockProcess | null = null;
  private unavailable = false;
  private readonly spawn: LockSpawner;

  constructor(private readonly opts: SleepLockOptions) {
    this.spawn = opts.spawn ?? spawnLock;
  }

  get held(): boolean {
    return this.child !== null;
  }

  /** Takes the lock when `renting` names a surface, and lets it go when it names none. */
  update(renting: readonly string[]): void {
    if (renting.length > 0 && this.child === null && !this.unavailable) this.hold(renting);
    else if (renting.length === 0 && this.child !== null) this.release('no surface rents machines now');
  }

  private hold(renting: readonly string[]): void {
    const names = renting.join(', ');
    const command = inhibitCommand(this.opts.host, `${names} rents machines`);
    if (command === null) {
      this.unavailable = true;
      this.opts.log(`no sleep lock on ${this.opts.host.platform}: keep this machine awake while ${names} rents machines`);
      return;
    }
    const [cmd, args] = command;
    const child = this.spawn(cmd, args);
    this.child = child;
    const lost = (why: string): void => {
      if (this.child !== child) return;
      this.child = null;
      this.unavailable = true;
      this.opts.log(`sleep lock lost: ${why}. This machine may sleep while ${names} rents machines`);
    };
    child.once('error', (error) => lost(`${cmd} cannot start (${error.message})`));
    child.once('exit', (code, signal) => lost(`${cmd} exited with ${signal ?? `code ${code ?? 'unknown'}`}`));
    this.opts.log(`sleep lock held: ${names} rents machines`);
  }

  /** Lets the lock go. */
  release(why = 'the run ended'): void {
    const child = this.child;
    if (child === null) return;
    this.child = null;
    child.kill('SIGTERM');
    this.opts.log(`sleep lock released: ${why}`);
  }
}
