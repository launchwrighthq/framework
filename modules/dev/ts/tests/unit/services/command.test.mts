import { describe, expect, it } from 'vitest';
import { type DevCommandSpec, OLD_NAME, placed, subcommandWords, UNDER_DEV } from '../../../src/services/command.mts';

const run = async (): Promise<number> => 0;
const spec = (name: string): DevCommandSpec => ({ name, summary: `summary of ${name}`, run });

describe('placed', () => {
  it('puts a command under lw dev as a visible subcommand', () => {
    expect(placed(UNDER_DEV, spec('services up'))).toEqual({ name: 'dev services up', summary: 'summary of services up', run });
  });

  it('keeps the old top-level name of a command and hides it', () => {
    expect(placed(OLD_NAME, spec('services up'))).toEqual({ name: 'services up', summary: 'summary of services up', run, hidden: true });
  });
});

describe('subcommandWords', () => {
  it('gives each subcommand word of lw dev once, in order', () => {
    expect(subcommandWords(['dev', 'dev stop', 'dev services up', 'dev services down', 'ps', 'dev status'].map(spec))).toEqual(['stop', 'services', 'status']);
  });
});
