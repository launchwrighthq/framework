import { testingConfig } from '../config.mts';
import { renderRule } from '../services/rule-file.mts';
import type { TestCommandOptions, TestSubcommand } from './test.command.mts';

const rulesCommand: TestSubcommand = {
  name: 'rules',
  summary: 'Print the testing rule file that lw harness sync writes to .claude/rules/lw/testing.md',
  async run(args: string[], opts?: TestCommandOptions): Promise<number> {
    const out = opts?.out ?? ((line: string) => process.stdout.write(`${line}\n`));
    const err = opts?.err ?? ((line: string) => process.stderr.write(`${line}\n`));
    if (args.length > 0) {
      err('usage: lw test rules');
      return 2;
    }
    const section = opts?.config?.testing;
    const harness = opts?.config?.harness as { testCommand?: unknown } | undefined;
    const testCommand = typeof harness?.testCommand === 'string' ? harness.testCommand : undefined;
    const text = renderRule(testingConfig.parse(typeof section === 'object' && section !== null ? section : {}), testCommand);
    for (const line of text.replace(/\n$/, '').split('\n')) out(line);
    return 0;
  },
};

export default rulesCommand;
