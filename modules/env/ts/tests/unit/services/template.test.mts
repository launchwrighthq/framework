import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkLayout, type EnvKey, type EnvRegistry, loadEnvRegistry, renderCiTemplate, renderEnvTemplate, renderTemplate } from '../../../src/index.mts';
import { FIXTURE_PATHS, TEMPLATE } from '../../support/paths.mts';

const GOLDEN = readFileSync(TEMPLATE, 'utf8');

describe('renderTemplate', () => {
  it('matches the golden master', async () => {
    const registry = await loadEnvRegistry(FIXTURE_PATHS);
    expect(renderTemplate(registry, { secretsBlank: true })).toBe(GOLDEN);
  });

  it('writes a master that passes L1 to L7', async () => {
    const registry = await loadEnvRegistry(FIXTURE_PATHS);
    expect(checkLayout(renderTemplate(registry, { secretsBlank: true }))).toEqual([]);
    expect(checkLayout(renderTemplate(registry, { secretsBlank: false }))).toEqual([]);
  });

  it('blanks a secret default only when secretsBlank is set', async () => {
    const registry = await loadEnvRegistry(FIXTURE_PATHS);
    expect(renderTemplate(registry, { secretsBlank: true })).not.toContain('sk-module-default');
    expect(renderTemplate(registry, { secretsBlank: false })).toContain('LLM_ANTHROPIC_API_KEY=sk-module-default\n');
  });

  it('never writes an environment value', async () => {
    const registry = await loadEnvRegistry(FIXTURE_PATHS);
    const text = renderTemplate(registry, { secretsBlank: false });
    expect(text).not.toContain('sk-local-test');
    expect(text).not.toContain('127.0.0.1');
  });

  it('writes only the top block for an empty registry', () => {
    const text = renderTemplate({ keys: [], environments: {} }, { secretsBlank: true });
    expect(text.split('\n\n')).toHaveLength(1);
    expect(text.endsWith('\n')).toBe(true);
  });

  it('leaves an operator-only key out and keeps a key of scope both', () => {
    const text = renderTemplate(SCOPED, { secretsBlank: true });
    expect(text).not.toContain('GHCR_TOKEN');
    expect(text).toContain('\nPORT=3000\n');
    expect(text).toContain('\nAWS_REGION=\n');
  });
});

const key = (name: string, block: string, extra: Partial<EnvKey> = {}): EnvKey => ({ name, type: 'string', secret: false, required: false, summary: 's', block, ...extra });
/** PORT is an app key, GHCR_TOKEN an operator key, AWS_REGION a key of both, DEPLOY_HOST a second operator key of block Deploy. */
const SCOPED: EnvRegistry = {
  keys: [
    key('DEPLOY_HOST', 'Deploy', { scope: 'operator', default: 'node-1' }),
    key('PORT', 'Server', { default: '3000' }),
    key('GHCR_TOKEN', 'Registry', { scope: 'operator', secret: true, default: 'not-in-a-template' }),
    key('AWS_REGION', 'AWS', { scope: 'both' }),
  ],
  environments: { production: { PORT: '8080' } },
};

describe('renderCiTemplate', () => {
  it('writes the operator and both keys with the blocks and order of the declarations, secrets blank', () => {
    expect(renderCiTemplate(SCOPED)).toBe('# Deploy\nDEPLOY_HOST=node-1\n\n# Registry\nGHCR_TOKEN=\n\n# AWS\nAWS_REGION=\n');
  });

  it('keeps each extra key line in its block, after the declared keys, or in a block of its own at the end', () => {
    const extra = [
      { key: 'DEPLOY_HOST_STAGING', block: 'Deploy', line: 'DEPLOY_HOST_STAGING=node-2' },
      { key: 'SENTRY_AUTH_TOKEN', block: 'Sentry', line: 'SENTRY_AUTH_TOKEN=' },
    ];
    const text = renderCiTemplate(SCOPED, extra);
    expect(text).toBe('# Deploy\nDEPLOY_HOST=node-1\nDEPLOY_HOST_STAGING=node-2\n\n# Registry\nGHCR_TOKEN=\n\n# AWS\nAWS_REGION=\n\n# Sentry\nSENTRY_AUTH_TOKEN=\n');
    expect(checkLayout(text, undefined, { plain: true })).toEqual([]);
  });

  it('writes an empty file for a registry with no operator key', () => {
    expect(renderCiTemplate({ keys: [key('PORT', 'Server')], environments: {} })).toBe('');
  });
});

describe('renderEnvTemplate', () => {
  it('lists the app keys with the environment values and leaves an operator-only key out', () => {
    expect(renderEnvTemplate(SCOPED, 'production')).toBe('# Server\nPORT=8080\n\n# AWS\nAWS_REGION=\n');
  });
});
