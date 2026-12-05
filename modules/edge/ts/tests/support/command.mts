// Runs `lw edge` and collects its exit code and lines.
import { edgeCommand, type EdgeManager } from '../../src/index.mts';

export async function run(args: string[], cwd: string, edge?: EdgeManager, config?: Record<string, unknown>): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await edgeCommand.run(args, { cwd, out: (l) => out.push(l), err: (l) => err.push(l), ...(edge ? { edge } : {}), ...(config ? { config } : {}) });
  return { code, out, err };
}
