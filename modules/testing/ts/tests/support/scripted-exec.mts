import type { Exec, ExecOptions } from '../../src/drivers/target/devbox-client.mts';

/** One command a scripted exec received. */
export interface ExecCall {
  cmd: string;
  args: string[];
  env: Record<string, string> | undefined;
}

/** What a scripted command prints and its exit code. */
export interface ExecAnswer {
  lines?: string[];
  code?: number;
}

/**
 * An Exec that starts no process: `answer` gives the lines and the code of each command, and
 * `calls` keeps every command in order.
 */
export function scriptedExec(answer: (cmd: string, args: string[], opts: ExecOptions) => ExecAnswer): Exec & { calls: ExecCall[] } {
  const calls: ExecCall[] = [];
  const exec = async (cmd: string, args: string[], opts: ExecOptions): Promise<number> => {
    calls.push({ cmd, args, env: opts.env });
    const a = answer(cmd, args, opts);
    for (const line of a.lines ?? []) opts.onLine(line);
    return a.code ?? 0;
  };
  return Object.assign(exec, { calls });
}
