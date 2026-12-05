// `lw test --stress`: one busy loop per CPU at the lowest priority during the repeats,
// so a test that depends on idle CPUs fails here and not on a loaded CI machine.
import { type ChildProcess, spawn } from 'node:child_process';
import { constants, setPriority } from 'node:os';
import { LaunchwrightError } from '@launchwrighthq/kernel';

const LOWEST = constants.priority.PRIORITY_LOW;

function stopped(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once('exit', () => resolve());
  });
}

/** Starts `count` Node processes that spin. `stop` kills them and waits for their exit. */
export const busyLoops: { start(count: number): { pids: number[]; stop(): Promise<void> } } = {
  start(count) {
    // No timeout: a loop spins for all the repeats of the run, and the caller ends it with stop().
    const children = Array.from({ length: count }, () => spawn(process.execPath, ['-e', 'for (;;) {}'], { stdio: 'ignore' }));
    const pids: number[] = [];
    for (const child of children) {
      if (child.pid === undefined) throw new LaunchwrightError('testing.process', 'cannot start a busy loop for --stress');
      setPriority(child.pid, LOWEST);
      pids.push(child.pid);
    }
    return {
      pids,
      async stop() {
        for (const child of children) child.kill('SIGKILL');
        await Promise.all(children.map(stopped));
      },
    };
  },
};
