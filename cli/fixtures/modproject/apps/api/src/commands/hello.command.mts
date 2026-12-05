/** `lw hello`: a project command for the CLI tests. */
export default {
  name: 'hello',
  summary: 'Say hello',
  async run(args: string[], opts: { cwd: string; out: (line: string) => void; config: Record<string, unknown> }): Promise<number> {
    opts.out(`hello ${args.join(' ')} from ${String((opts.config.ci as { gate: unknown[] }).gate.length)} gate step`);
    return 0;
  },
};
