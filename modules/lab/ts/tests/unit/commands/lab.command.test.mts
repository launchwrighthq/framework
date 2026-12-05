import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { labCommand } from '../../../src/commands/lab.command.mts';
import { labProject, makeMeta, readJson } from '../../support/lab-project.mts';

function io(root: string, config: Record<string, unknown> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, opts: { cwd: root, out: (l: string) => void out.push(l), err: (l: string) => void err.push(l), config } };
}

describe('labCommand', () => {
  it('prints the usage of every subcommand and exits 2 for an unknown one', async () => {
    const run = io(await labProject());
    expect(await labCommand.run(['fly'], run.opts)).toBe(2);
    for (const sub of ['open', 'list', 'new', 'check', 'run', 'stop', 'shot', 'pick', 'ship', 'drop', 'unblind']) {
      expect(run.err.join('\n')).toContain(`lw lab ${sub}`);
    }
  });

  it('prints the usage on standard output for --help and exits 0', async () => {
    const run = io(await labProject());
    expect(await labCommand.run(['--help'], run.opts)).toBe(0);
    expect(run.out[0]).toMatch(/^usage: lw lab open/);
  });

  it('writes a new experiment and prints each file', async () => {
    const root = await labProject();
    const run = io(root);
    expect(await labCommand.run(['new', 'pricing', '--type', 'data'], run.opts)).toBe(0);
    expect(run.out).toContain('wrote lab/pricing/meta.json');
    expect(await readJson(root, 'lab/pricing/meta.json')).toMatchObject({ type: 'data', status: 'open' });
  });

  it('refuses a dated slug and names the slug rule', async () => {
    const root = await labProject();
    const run = io(root);
    expect(await labCommand.run(['new', '2026-11-24-x', '--type', 'ui'], run.opts)).toBe(1);
    expect(run.err.join('\n')).toContain('breaks the slug rule');
    expect(await readdir(root)).toEqual([]);
  });

  it('refuses a type that is not one of the four', async () => {
    const run = io(await labProject());
    expect(await labCommand.run(['new', 'pricing', '--type', 'bench'], run.opts)).toBe(2);
    expect(run.err[0]).toBe('--type bench is not one of ui, data, model, review');
  });

  it('picks with --no-shots and writes the note', async () => {
    const root = await labProject({ 'lab/pricing/meta.json': makeMeta() });
    const run = io(root);
    expect(await labCommand.run(['pick', 'pricing', 'a', '--note', 'the shorter rule', '--no-shots'], run.opts)).toBe(0);
    expect(await readJson(root, 'lab/pricing/meta.json')).toMatchObject({ status: 'picked', picked: ['a'], note: 'the shorter rule' });
  });

  it('exits 1 on a pick of an unknown variant and names the variants', async () => {
    const run = io(await labProject({ 'lab/pricing/meta.json': makeMeta() }));
    expect(await labCommand.run(['pick', 'pricing', 'z', '--no-shots'], run.opts)).toBe(1);
    expect(run.err[0]).toBe('lw lab pick: lab/pricing has no variant z. The variants are current, a.');
  });

  it('needs --ref to ship and --reason to drop', async () => {
    const run = io(await labProject({ 'lab/pricing/meta.json': makeMeta({ status: 'picked', picked: ['a'] }) }));
    expect(await labCommand.run(['ship', 'pricing'], run.opts)).toBe(2);
    expect(await labCommand.run(['drop', 'pricing'], run.opts)).toBe(2);
    expect(run.err).toContain('lw lab ship needs --ref <commit or version>');
    expect(run.err).toContain('lw lab drop needs --reason <text>');
  });

  it('drops an experiment with its reason and leaves the folder in place', async () => {
    const root = await labProject({ 'lab/pricing/meta.json': makeMeta() });
    expect(await labCommand.run(['drop', 'pricing', '--reason', 'the rule moved to config'], io(root).opts)).toBe(0);
    expect(await readJson(root, 'lab/pricing/meta.json')).toMatchObject({ status: 'dropped', reason: 'the rule moved to config' });
  });

  it('writes the unblind marker of a blind question only', async () => {
    const ask = { kind: 'pair', question: 'Which voice?', blind: true };
    const root = await labProject({ 'lab/voice/meta.json': makeMeta({ type: 'review', ask }), 'lab/open/meta.json': makeMeta({ type: 'review', ask: { ...ask, blind: false } }) });
    const run = io(root);
    expect(await labCommand.run(['unblind', 'voice'], run.opts)).toBe(0);
    expect(await readFile(join(root, 'lab/voice/unblind'), 'utf8')).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(await labCommand.run(['unblind', 'open'], run.opts)).toBe(1);
    expect(run.err[0]).toBe('lw lab unblind: lab/open asks no blind question, so its results show already');
  });

  it('exits 1 and names the key of a bad lab config', async () => {
    const run = io(await labProject(), { lab: { maxFileBytes: -1 } });
    expect(await labCommand.run(['new', 'pricing', '--type', 'ui'], run.opts)).toBe(1);
    expect(run.err[0]).toMatch(/^lw lab new: config key "lab.maxFileBytes"/);
  });
});
