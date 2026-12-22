import { describe, expect, it } from 'vitest';
import { harnessConfig } from '../../src/config.mts';

describe('harnessConfig', () => {
  const refused = (value: unknown): boolean => !harnessConfig.safeParse(value).success;

  it('refuses a gate mode that is full, none or no mode name, and an empty gate command', () => {
    expect(refused({ land: { gates: { full: 'lw verify' } } })).toBe(true);
    expect(refused({ land: { gates: { none: 'true' } } })).toBe(true);
    expect(refused({ land: { gates: { '2fast': 'true' } } })).toBe(true);
    expect(refused({ land: { gates: { 'a b': 'true' } } })).toBe(true);
    expect(refused({ land: { gates: { changed: '' } } })).toBe(true);
    expect(refused({ land: { gates: { 'changed-only_2': 'ci verify --changed' } } })).toBe(false);
  });

  it('takes a default gate that is full or a key of land.gates, and refuses none and an unknown mode', () => {
    expect(refused({ land: { defaultGate: 'none' } })).toBe(true);
    expect(refused({ land: { defaultGate: 'changed' } })).toBe(true);
    expect(refused({ land: { defaultGate: 'changed', gates: { changed: 'ci verify --changed' } } })).toBe(false);
    expect(refused({ land: { defaultGate: 'full', gates: { changed: 'ci verify --changed' } } })).toBe(false);
  });

  it('takes an empty explain command and probe command as off', () => {
    expect(harnessConfig.parse({ land: { explainCommand: '', probeCommand: '' } }).land).toMatchObject({ explainCommand: '', probeCommand: '' });
  });

  it('refuses an empty gate file pattern and a verify skill that is no text, and takes an empty gate file list', () => {
    expect(refused({ land: { gateFiles: [''] } })).toBe(true);
    expect(refused({ verifySkill: ['lw-verify'] })).toBe(true);
    expect(refused({ land: { gateFiles: [] }, verifySkill: '' })).toBe(false);
  });

  it('gives a -u text that says it does not raise the effort level', () => {
    expect(harnessConfig.parse({}).directives['-u']).toBe(
      'Use the maximum amount of reasoning on this. Be thorough. This flag does not raise the effort level. When the prompt does not hold the word ultrathink, tell the user in one line to type that word in the prompt to raise it.',
    );
  });

  it('refuses a plain env file entry that is a pattern or empty', () => {
    expect(refused({ plainEnvFiles: ['.env.*'] })).toBe(true);
    expect(refused({ plainEnvFiles: ['.env.?'] })).toBe(true);
    expect(refused({ plainEnvFiles: [''] })).toBe(true);
    expect(refused({ plainEnvFiles: ['.env.sample-values'] })).toBe(false);
  });

  it('refuses another githooks.global value, a negative rule cap, an empty rule path list and another missingAssets value', () => {
    expect(refused({ githooks: { global: 'off' } })).toBe(true);
    expect(refused({ rules: { maxChars: -1 } })).toBe(true);
    expect(refused({ rules: { maxChars: 1.5 } })).toBe(true);
    expect(refused({ rules: { paths: { codex: [] } } })).toBe(true);
    expect(refused({ rules: { paths: { codex: ['a"b'] } } })).toBe(true);
    expect(refused({ specs: { missingAssets: 'skip' } })).toBe(true);
    expect(refused({ specs: { commit: 'never' } })).toBe(true);
    expect(refused({ agentsSkills: 'none' })).toBe(true);
    expect(refused({ land: { removeWorktree: 'yes' } })).toBe(true);
    expect(refused({ specs: { wordmark: '' } })).toBe(true);
  });
});
