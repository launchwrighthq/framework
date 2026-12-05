import { describe, expect, it } from 'vitest';
import { BootError, createApp, jsonLogger, kernelProvider, provider, z } from '../../src/index.mts';

const silent = jsonLogger({ write: () => undefined });

const mailSection = z.strictObject({
  from: z.string().default('app@example.com'),
  retry: z.strictObject({ attempts: z.number().int().default(3), backoffMs: z.number().int().default(500) }).prefault({}),
  extra: z.record(z.string(), z.unknown()).optional(),
});

function boot(config: Record<string, unknown>) {
  const mail = provider({ name: 'mail', config: { section: 'mail', schema: mailSection }, register: () => undefined });
  return createApp({ providers: [kernelProvider, mail], config, logger: silent });
}

function bootFailure(config: Record<string, unknown>): BootError {
  try {
    boot(config);
  } catch (err) {
    if (err instanceof BootError) return err;
    throw err;
  }
  throw new Error('expected the boot to fail');
}

describe('strict config sections', () => {
  it('fails the boot on an unknown key and names the section and the closest known key', () => {
    const err = bootFailure({ mail: { form: 'a@b.test' } });
    expect(err).toMatchObject({ code: 'config.key.unknown', context: { module: 'mail', key: 'mail.form', section: 'mail', closest: 'mail.from', envFile: '.env' } });
    expect(err.message).toContain('the closest known key is "mail.from"');
  });

  it('names the closest key of a nested object', () => {
    const err = bootFailure({ mail: { retry: { atempts: 5 } } });
    expect(err.context).toMatchObject({ key: 'mail.retry.atempts', closest: 'mail.retry.attempts' });
  });

  it('names every unknown key of one object in the message', () => {
    const err = bootFailure({ mail: { form: 'a@b.test', retyr: {} } });
    expect(err.context).toMatchObject({ key: 'mail.form', unknown: ['mail.form', 'mail.retyr'] });
    expect(err.message).toContain('other unknown keys: "mail.retyr"');
  });

  it('reports the unknown key before another bad key of the section', () => {
    const err = bootFailure({ mail: { from: 7, retyr: {} } });
    expect(err).toMatchObject({ code: 'config.key.unknown', context: { key: 'mail.retyr', closest: 'mail.retry' } });
  });

  it('fails the kernel section on an unknown key', () => {
    const err = bootFailure({ kernel: { rol: 'web' } });
    expect(err.context).toMatchObject({ module: 'kernel', key: 'kernel.rol', closest: 'kernel.role' });
  });

  it('passes the extra key through as it is', () => {
    const app = boot({ mail: { extra: { tags: ['a'], nested: { any: 1 } } } });
    expect(app.config.section<z.infer<typeof mailSection>>('mail').extra).toEqual({ tags: ['a'], nested: { any: 1 } });
  });
});
