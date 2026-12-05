import { describe, expect, it } from 'vitest';
import { parseTargets, targetKeys } from '../../../src/index.mts';

const FILE = parseTargets(`
project = "acme"

[targets.web]
driver = "compose-ssh"

[targets.app]
driver = "digitalocean-app"

[targets.lab]
driver = "fake"
`);

describe('targetKeys', () => {
  it('gives the sorted keys of the drivers of the named targets', () => {
    expect(targetKeys(FILE, 'production', ['web', 'app', 'lab'])).toEqual(['DEPLOY_SSH_KEY', 'DIGITALOCEAN_TOKEN']);
  });

  it('refuses a target that the targets file lacks', () => {
    expect(() => targetKeys(FILE, 'staging', ['stage'])).toThrow('environment staging names target stage, which deploy/targets.toml lacks (targets: web, app, lab)');
  });
});
