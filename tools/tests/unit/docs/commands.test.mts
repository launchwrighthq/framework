import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CommandSpec } from '../../../../cli/src/registry.mts';
import { cliCommands, pythonScripts } from '../../../docs/commands.mts';
import { alphaWith } from './support/module-source.mts';

const MINI = resolve(import.meta.dirname, '../../../fixtures/docs/mini-repo');

function spec(name: string, summary: string): CommandSpec {
  return { name, summary } as CommandSpec;
}

describe('cliCommands', () => {
  it('groups a manifest command under its module', () => {
    const out = cliCommands([alphaWith(['lw alpha sync'])], [spec('alpha sync', 'Sync alpha')]);
    expect(out.groups).toEqual([{ module: 'alpha', commands: [{ name: 'lw alpha sync', summary: 'Sync alpha' }] }]);
    expect(out.errors).toEqual([]);
  });
  it('refuses a manifest command that the CLI lacks', () => {
    expect(cliCommands([alphaWith(['lw alpha gone'])], []).errors).toEqual([
      'alpha: module.toml lists `lw alpha gone`, which the CLI does not register',
    ]);
  });
  it('takes the summary of a passthrough top word', () => {
    const out = cliCommands([alphaWith(['lw alpha run', 'lw-weights verify'])], [spec('alpha', 'Alpha commands'), spec('lw-weights', 'Weights tool')]);
    expect(out.groups).toEqual([
      {
        module: 'alpha',
        commands: [
          { name: 'lw alpha run', summary: 'Alpha commands' },
          { name: 'lw-weights verify', summary: 'Weights tool' },
        ],
      },
    ]);
    expect(out.errors).toEqual([]);
  });
  it('accepts a python console script of the module', () => {
    const scripts = { alpha: pythonScripts(MINI, 'alpha') };
    expect(scripts.alpha).toEqual(['lw-alpha']);
    const out = cliCommands([alphaWith(['lw-alpha run', 'lw-other run'])], [], scripts);
    expect(out.groups).toEqual([{ module: 'alpha', commands: [{ name: 'lw-alpha run', summary: 'Python command of launchwright-alpha' }] }]);
    expect(out.errors).toEqual(['alpha: module.toml lists `lw-other run`, which the CLI does not register']);
  });
  it('puts the passthrough of a python script in its module group', () => {
    const out = cliCommands([alphaWith(['lw-alpha run'])], [spec('alpha', 'Alpha through uv run')], { alpha: ['lw-alpha'] });
    expect(out.groups).toEqual([
      {
        module: 'alpha',
        commands: [
          { name: 'lw-alpha run', summary: 'Python command of launchwright-alpha' },
          { name: 'lw alpha', summary: 'Alpha through uv run' },
        ],
      },
    ]);
  });
  it('gives no scripts for a module without python', () => {
    expect(pythonScripts(MINI, 'beta')).toEqual([]);
  });
  it('puts an unclaimed spec in the core group', () => {
    const out = cliCommands([alphaWith([])], [spec('doctor', 'Check the machine')]);
    expect(out.groups).toEqual([{ module: null, commands: [{ name: 'lw doctor', summary: 'Check the machine' }] }]);
  });
  it('leaves a hidden spec out of every group', () => {
    const hidden = { ...spec('ps', 'List runs'), hidden: true } as CommandSpec;
    const out = cliCommands([alphaWith(['lw alpha ps'])], [spec('alpha ps', 'List runs'), hidden, spec('doctor', 'Check the machine')]);
    expect(out.groups).toEqual([
      { module: null, commands: [{ name: 'lw doctor', summary: 'Check the machine' }] },
      { module: 'alpha', commands: [{ name: 'lw alpha ps', summary: 'List runs' }] },
    ]);
  });
  it('matches a lw- command to the spec of the same full name', () => {
    const out = cliCommands([alphaWith(['lw-weights verify'])], [spec('lw-weights verify', 'Verify weights')]);
    expect(out.groups).toEqual([{ module: 'alpha', commands: [{ name: 'lw-weights verify', summary: 'Verify weights' }] }]);
  });
});
