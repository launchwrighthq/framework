import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { LIVE_ENV_FILE, live, liveEnv } from '../../../src/services/live.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';
import { withEnv } from '../../../src/services/with-env.mts';

describe('liveEnv', () => {
  it('reads the keys from the first file in a folder above', async () => {
    const root = await tmpDir();
    writeFileSync(join(root, LIVE_ENV_FILE), '# Live\nA_KEY=one\nB_KEY="two words"\nexport C_KEY=three\n');
    const deep = join(root, '.claude', 'worktrees', 'w1');
    mkdirSync(deep, { recursive: true });
    expect(liveEnv(['A_KEY', 'B_KEY'], ['C_KEY', 'D_KEY'], { from: deep, env: {} })).toEqual({ A_KEY: 'one', B_KEY: 'two words', C_KEY: 'three' });
  });

  it('reads the file that LW_TEST_LIVE_ENV names', async () => {
    const root = await tmpDir();
    const file = join(root, 'keys.env');
    writeFileSync(file, 'A_KEY=named\n');
    expect(liveEnv(['A_KEY'], [], { from: '/', env: { LW_TEST_LIVE_ENV: file } })).toEqual({ A_KEY: 'named' });
  });

  it('names a missing key and never a value', async () => {
    const root = await tmpDir();
    writeFileSync(join(root, LIVE_ENV_FILE), 'A_KEY=secret-value\nB_KEY=\n');
    const error = (() => {
      try {
        liveEnv(['A_KEY', 'B_KEY'], [], { from: root, env: {} });
      } catch (e) {
        return e;
      }
      return undefined;
    })();
    expect(error).toBeInstanceOf(LaunchwrightError);
    expect((error as LaunchwrightError).code).toBe('testing.live-env');
    expect((error as LaunchwrightError).message).toContain('B_KEY');
    expect((error as LaunchwrightError).message).not.toContain('secret-value');
  });
});

describe('live', () => {
  it('collects nothing without --live stripe', async () => {
    let ran = false;
    await withEnv({ LW_TEST_LIVE: undefined }, () => {
      const suite = live('stripe');
      expect(suite).not.toBe(describe);
      suite('Stripe refunds', () => {
        ran = true;
      });
      suite.each([1, 2])('row %s', () => {
        ran = true;
      });
    });
    expect(ran).toBe(false);
  });

  it('collects nothing for a provider that the list does not name', async () => {
    await withEnv({ LW_TEST_LIVE: 'aws,openai' }, () => {
      expect(live('stripe')).not.toBe(describe);
    });
  });

  it('gives describe when --live names the provider', async () => {
    await withEnv({ LW_TEST_LIVE: 'aws, stripe' }, () => {
      expect(live('stripe')).toBe(describe);
    });
  });
});
