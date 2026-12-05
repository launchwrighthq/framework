import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import servicesDefault, { servicesCommand } from '../../../src/commands/test-services.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

type Runner = NonNullable<Parameters<typeof servicesCommand>[0]>['runner'];

async function setup(runner: Runner): Promise<{ run: (args: string[]) => Promise<number>; out: string[]; err: string[]; calls: string[][] }> {
  const root = await tmpDir();
  const out: string[] = [];
  const err: string[] = [];
  const calls: string[][] = [];
  const recording: Runner = async (args, opts) => {
    calls.push(args);
    return runner!(args, opts);
  };
  const command = servicesCommand({ root, configDir: join(root, 'config'), runner: recording, out: (l) => out.push(l), err: (l) => err.push(l) });
  return { run: (args) => command.run(args), out, err, calls };
}

const ok: Runner = async (args) => ({ code: 0, stdout: args.includes('ps') ? 'NAME STATUS\nlw-test-postgres-1 running\n' : '', stderr: '' });

describe('lw test services', () => {
  it('exports the services subcommand by default', () => {
    expect(servicesDefault.name).toBe('services');
  });

  it('starts every service and prints its env lines', async () => {
    const t = await setup(ok);
    expect(await t.run(['up'])).toBe(0);
    expect(t.calls[0]).toEqual(expect.arrayContaining(['up', '-d', '--wait', 'postgres', 'rabbitmq', 'minio']));
    expect(t.out.map((l) => l.split('=')[0])).toEqual(['LW_TEST_DATABASE_URL', 'LW_TEST_REDIS_URL', 'LW_TEST_RABBITMQ_URL', 'LW_TEST_RABBITMQ_API_URL', 'LW_TEST_S3_URL', 'LW_TEST_S3_CREDENTIALS']);
  });

  it('starts MinIO alone and prints LW_TEST_S3_URL with LW_TEST_S3_CREDENTIALS', async () => {
    const t = await setup(ok);
    expect(await t.run(['up', 'minio'])).toBe(0);
    expect(t.calls[0]!.at(-1)).toBe('minio');
    expect(t.out).toEqual([expect.stringMatching(/^LW_TEST_S3_URL=http:\/\/lw-minio:lw-minio-local@127\.0\.0\.1:\d+$/), 'LW_TEST_S3_CREDENTIALS=static']);
  });

  it('starts only the named services', async () => {
    const t = await setup(ok);
    expect(await t.run(['up', 'postgres'])).toBe(0);
    expect(t.calls[0]!.at(-1)).toBe('postgres');
    expect(t.out).toEqual([expect.stringMatching(/^LW_TEST_DATABASE_URL=postgresql:\/\//)]);
  });

  it('prints the state of the services', async () => {
    const t = await setup(ok);
    expect(await t.run(['status'])).toBe(0);
    expect(t.out).toEqual(['NAME STATUS', 'lw-test-postgres-1 running']);
  });

  it('stops every service on down', async () => {
    const t = await setup(ok);
    expect(await t.run(['down'])).toBe(0);
    expect(t.calls[0]).toEqual(expect.arrayContaining(['rm', '--stop', '--force', 'postgres', 'rabbitmq', 'minio']));
  });

  it('exits 2 with the usage for an unknown subcommand or service', async () => {
    const t = await setup(ok);
    expect(await t.run(['restart'])).toBe(2);
    expect(await t.run(['up', 'mysql'])).toBe(2);
    expect(t.err.join('\n')).toContain('lw test services up|down|status');
    expect(t.calls).toEqual([]);
  });

  it('exits 2 with testing.services when Docker is missing', async () => {
    const t = await setup(async () => {
      throw new LaunchwrightError('dev.docker.missing', 'docker is not on PATH.');
    });
    expect(await t.run(['up'])).toBe(2);
    expect(t.err.join('\n')).toMatch(/testing\.services: Docker is not on PATH/);
  });
});
