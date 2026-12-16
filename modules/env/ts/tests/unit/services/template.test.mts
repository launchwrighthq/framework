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

  it('shows the example of a key without a default, and the default of a key with both', async () => {
    const text = renderTemplate(await loadEnvRegistry(FIXTURE_PATHS), { secretsBlank: true });
    expect(text).toContain('\nLOG_SAMPLE_RATE=0.25\n');
    expect(text).toContain('\nLOG_JSON=true\n');
  });

  it('leaves a launcher key out, so a plain file that holds it fails L4', async () => {
    const master = renderTemplate(await loadEnvRegistry(FIXTURE_PATHS), { secretsBlank: false });
    expect(master).not.toContain('LOG_INSTANCE');
    expect(checkLayout('# Logging\nLOG_LEVEL=info\nLOG_INSTANCE=web-1\n', master)).toEqual([
      { line: 3, key: 'LOG_INSTANCE', rule: 'L4', message: 'key LOG_INSTANCE is not in the master' },
    ]);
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
    expect(renderCiTemplate(SCOPED)).toBe('# Deploy\n# s\nDEPLOY_HOST=node-1\n\n# Registry\n# s\nGHCR_TOKEN=\n\n# AWS\n# s\nAWS_REGION=\n');
  });

  it('writes the summary of each key above its line, and no comment line for a key without a summary', () => {
    const reg: EnvRegistry = {
      keys: [key('DEPLOY_HOST', 'Deploy', { scope: 'operator', summary: 'Host that the deploy run reaches' }), key('DEPLOY_USER', 'Deploy', { scope: 'operator', summary: '' })],
      environments: {},
    };
    const text = renderCiTemplate(reg);
    expect(text).toBe('# Deploy\n# Host that the deploy run reaches\nDEPLOY_HOST=\nDEPLOY_USER=\n');
    expect(checkLayout(text, undefined, { pairExample: true })).toEqual([]);
  });

  it('writes a file that the pair example check accepts and the plain file check refuses for each comment line', () => {
    const text = renderCiTemplate(SCOPED);
    expect(checkLayout(text, undefined, { pairExample: true })).toEqual([]);
    expect(checkLayout(text, undefined, { plain: true }).map((finding) => `${finding.line} ${finding.rule}`)).toEqual(['2 L3', '6 L3', '10 L3']);
  });

  it('keeps each extra key line with its comment line in its block, after the declared keys, or in a block of its own at the end', () => {
    const extra = [
      { key: 'DEPLOY_HOST_STAGING', block: 'Deploy', line: 'DEPLOY_HOST_STAGING=node-2', comment: '# Host of staging' },
      { key: 'SENTRY_AUTH_TOKEN', block: 'Sentry', line: 'SENTRY_AUTH_TOKEN=' },
    ];
    const text = renderCiTemplate(SCOPED, extra);
    expect(text).toBe(
      '# Deploy\n# s\nDEPLOY_HOST=node-1\n# Host of staging\nDEPLOY_HOST_STAGING=node-2\n\n# Registry\n# s\nGHCR_TOKEN=\n\n# AWS\n# s\nAWS_REGION=\n\n# Sentry\nSENTRY_AUTH_TOKEN=\n',
    );
    expect(checkLayout(text, undefined, { pairExample: true })).toEqual([]);
  });

  it('shows the example of an operator key and leaves an operator launcher key out', () => {
    const reg: EnvRegistry = {
      keys: [key('DEPLOY_HOST', 'Deploy', { scope: 'operator', example: 'node-1.example.test' }), key('DEPLOY_SLOT', 'Deploy', { scope: 'operator', launcher: true })],
      environments: {},
    };
    expect(renderCiTemplate(reg)).toBe('# Deploy\n# s\nDEPLOY_HOST=node-1.example.test\n');
  });

  it('writes an empty file for a registry with no operator key', () => {
    expect(renderCiTemplate({ keys: [key('PORT', 'Server')], environments: {} })).toBe('');
  });
});

describe('renderEnvTemplate', () => {
  it('leaves out a key whose environments list does not name the environment, while the master keeps it', async () => {
    const registry = await loadEnvRegistry(FIXTURE_PATHS);
    expect(renderEnvTemplate(registry, 'production')).not.toContain('LOG_SAMPLE_RATE');
    expect(renderEnvTemplate(registry, 'staging')).toContain('\nLOG_SAMPLE_RATE=0.25\n');
    expect(renderTemplate(registry, { secretsBlank: true })).toContain('\nLOG_SAMPLE_RATE=0.25\n');
  });

  it('lists the app keys with the environment values and leaves an operator-only key out', () => {
    expect(renderEnvTemplate(SCOPED, 'production')).toBe('# Server\nPORT=8080\n\n# AWS\nAWS_REGION=\n');
  });

  it('shows the example where the key has no environment value and no default, and leaves a launcher key out', () => {
    const reg: EnvRegistry = {
      keys: [
        key('PORT', 'Server', { example: '3000' }),
        key('HOST', 'Server', { example: 'example.test' }),
        key('API_TOKEN', 'Server', { secret: true, example: 'not-in-a-template' }),
        key('WORKER_INDEX', 'Server', { launcher: true, default: '0' }),
      ],
      environments: { production: { HOST: 'app.example.test' } },
    };
    expect(renderEnvTemplate(reg, 'production')).toBe('# Server\nPORT=3000\nHOST=app.example.test\nAPI_TOKEN=\n');
  });
});

/** ASSETS_GL_ACCESS_KEY_ID is a tool key, PORT an app key and GHCR_TOKEN an operator key. */
const TOOL: EnvRegistry = {
  keys: [key('PORT', 'Server', { default: '3000' }), key('ASSETS_GL_ACCESS_KEY_ID', 'Assets', { scope: 'tool', secret: true }), key('GHCR_TOKEN', 'Registry', { scope: 'operator', secret: true })],
  environments: {},
};

describe('the tool scope in the templates', () => {
  it('lists a tool key in the master with a blank secret', () => {
    expect(renderTemplate(TOOL, { secretsBlank: true })).toContain('\n# Assets\n# s\nASSETS_GL_ACCESS_KEY_ID=\n');
  });

  it('lists a tool key in the template of local and in no other environment template', () => {
    expect(renderEnvTemplate(TOOL, 'local')).toBe('# Server\nPORT=3000\n\n# Assets\nASSETS_GL_ACCESS_KEY_ID=\n');
    for (const env of ['production', 'staging', 'preview']) expect(renderEnvTemplate(TOOL, env)).toBe('# Server\nPORT=3000\n');
  });

  it('lists a tool key in the CI template beside the operator keys', () => {
    expect(renderCiTemplate(TOOL)).toBe('# Assets\n# s\nASSETS_GL_ACCESS_KEY_ID=\n\n# Registry\n# s\nGHCR_TOKEN=\n');
  });

  it('leaves a tool launcher key out of every template', () => {
    const reg: EnvRegistry = { keys: [key('ASSETS_SLOT', 'Assets', { scope: 'tool', launcher: true })], environments: {} };
    expect(renderTemplate(reg, { secretsBlank: true })).not.toContain('ASSETS_SLOT');
    expect(renderEnvTemplate(reg, 'local')).not.toContain('ASSETS_SLOT');
    expect(renderCiTemplate(reg)).toBe('');
  });
});
