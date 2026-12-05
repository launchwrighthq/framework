import { createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { qaIntakeProvider } from '../../../src/intake/provider.mts';
import { qaProvider } from '../../../src/provider.mts';

function app(qa: Record<string, unknown>) {
  return createApp({ providers: [qaProvider, qaIntakeProvider], config: { qa }, env: 'local' });
}

describe('qaIntakeProvider', () => {
  it('boots with the intake defaults when qa.intake is not set', async () => {
    const a = app({});
    await expect(a.boot()).resolves.toBeUndefined();
    await a.shutdown();
  });

  it('fails boot with qa.intake.config and names the key when qa.intake.maxFileMb is not a number', async () => {
    await expect(app({ intake: { maxFileMb: 'big' } }).boot()).rejects.toMatchObject({ code: 'qa.intake.config', message: expect.stringContaining('qa.intake.maxFileMb') });
  });
});
