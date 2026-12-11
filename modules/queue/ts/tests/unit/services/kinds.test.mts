import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BootError, LaunchwrightError } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { isRemoteJob, KindContracts, KINDS_DIR, remoteJob } from '../../../src/index.mts';

const TRANSCRIBE = {
  kind: 'media.transcribe',
  owner: 'ai',
  payload: { type: 'object', required: ['videoId'], properties: { videoId: { type: 'string' } }, additionalProperties: false },
};

/** A project root with one contract file per entry of `kinds`. */
async function project(kinds: Array<Record<string, unknown>>, name?: string): Promise<string> {
  const root = await tmpDir();
  await mkdir(join(root, KINDS_DIR), { recursive: true });
  for (const k of kinds) await writeFile(join(root, KINDS_DIR, name ?? `${String(k.kind)}.json`), JSON.stringify(k));
  return root;
}

async function loaded(kinds: Array<Record<string, unknown>>): Promise<KindContracts> {
  const contracts = KindContracts.load(await project(kinds));
  if (contracts === undefined) throw new Error('the project has a kinds folder');
  return contracts;
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof LaunchwrightError) return err.code;
    throw err;
  }
  throw new Error('the call did not throw');
}

describe('remoteJob', () => {
  it('gives a reference with the kind and no handler', () => {
    const ref = remoteJob<{ videoId: string }>('media.transcribe');
    expect(ref).toEqual({ kind: 'media.transcribe', remote: true });
    expect(isRemoteJob(ref)).toBe(true);
  });

  it('refuses a kind that is not dotted snake case', () => {
    expect(codeOf(() => remoteJob('Transcribe'))).toBe('queue.job.kind');
  });
});

describe('KindContracts', () => {
  it('gives undefined for a project with no kinds folder', async () => {
    expect(KindContracts.load(await tmpDir())).toBeUndefined();
  });

  it('reads the kind, the owner and the payload schema of a contract file', async () => {
    expect((await loaded([TRANSCRIBE])).get('media.transcribe')).toEqual(TRANSCRIBE);
  });

  it('refuses a file whose name differs from its kind', async () => {
    const root = await project([TRANSCRIBE], 'media.other.json');
    expect(codeOf(() => KindContracts.load(root))).toBe('queue.kind.invalid');
  });

  it('refuses a file with no owner', async () => {
    const root = await project([{ kind: 'media.transcribe', payload: {} }]);
    expect(codeOf(() => KindContracts.load(root))).toBe('queue.kind.invalid');
  });

  it('returns the payload that passes the schema of the contract', async () => {
    expect((await loaded([TRANSCRIBE])).checkDispatch('media.transcribe', { videoId: 'v1' }, ['api', 'ai'])).toEqual({ videoId: 'v1' });
  });

  it('refuses a dispatch of a kind with no contract file as queue.kind.unknown', async () => {
    const contracts = await loaded([TRANSCRIBE]);
    expect(codeOf(() => contracts.checkDispatch('media.transcrib', { videoId: 'v1' }, ['ai']))).toBe('queue.kind.unknown');
  });

  it('refuses a payload that fails the schema as queue.payload.invalid', async () => {
    const contracts = await loaded([TRANSCRIBE]);
    expect(codeOf(() => contracts.checkDispatch('media.transcribe', { videoId: 7 }, ['ai']))).toBe('queue.payload.invalid');
  });

  it('refuses a kind whose owner app is not in the apps as queue.kind.owner.missing', async () => {
    const contracts = await loaded([TRANSCRIBE]);
    expect(codeOf(() => contracts.checkDispatch('media.transcribe', { videoId: 'v1' }, ['api']))).toBe('queue.kind.owner.missing');
  });

  it('refuses a driver with no Python worker for a Python owner app as queue.kind.driver', async () => {
    const contracts = await loaded([TRANSCRIBE]);
    expect(codeOf(() => contracts.checkDriver('media.transcribe', 'sqs', [{ name: 'ai', runtime: 'python' }]))).toBe('queue.kind.driver');
  });

  it('names the kind, the owner app and the driver in the queue.kind.driver message', async () => {
    const contracts = await loaded([TRANSCRIBE]);
    expect(() => contracts.checkDriver('media.transcribe', 'sqs', [{ name: 'ai', runtime: 'python' }])).toThrowError(
      'job kind media.transcribe belongs to app ai (python), and queue driver sqs has no Python worker. Use postgres, rabbitmq or bullmq.',
    );
  });

  it.each(['postgres', 'rabbitmq', 'bullmq'])('passes a Python owner app on driver %s', async (driver) => {
    const contracts = await loaded([TRANSCRIBE]);
    expect(contracts.checkDriver('media.transcribe', driver, [{ name: 'ai', runtime: 'python' }])).toBeUndefined();
  });

  it('refuses the fake driver for a Python owner app, because no Python worker reads its memory', async () => {
    const contracts = await loaded([TRANSCRIBE]);
    expect(codeOf(() => contracts.checkDriver('media.transcribe', 'fake', [{ name: 'ai', runtime: 'python' }]))).toBe('queue.kind.driver');
  });

  it('passes any driver for a node owner app or an owner with no runtime', async () => {
    const contracts = await loaded([TRANSCRIBE]);
    expect(contracts.checkDriver('media.transcribe', 'sqs', [{ name: 'ai', runtime: 'node' }])).toBeUndefined();
    expect(contracts.checkDriver('media.transcribe', 'sqs', [{ name: 'ai' }])).toBeUndefined();
  });

  it('stops the boot of an owner app with no handler for its kind', async () => {
    const contracts = await loaded([TRANSCRIBE]);
    let thrown: unknown;
    try {
      contracts.checkWorker('ai', ['queue.retention']);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(BootError);
    expect((thrown as BootError).code).toBe('queue.kind.unhandled');
  });

  it('stops the boot of an app with a handler for a kind of another app', async () => {
    const contracts = await loaded([TRANSCRIBE]);
    let thrown: unknown;
    try {
      contracts.checkWorker('api', ['media.transcribe']);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(BootError);
    expect((thrown as BootError).code).toBe('queue.kind.owner');
  });

  it('passes an owner app that handles each kind it owns', async () => {
    expect((await loaded([TRANSCRIBE])).checkWorker('ai', ['media.transcribe', 'queue.retention'])).toBeUndefined();
  });
});
