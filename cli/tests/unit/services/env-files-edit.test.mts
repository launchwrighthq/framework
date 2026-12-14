import { describe, expect, it } from 'vitest';
import { configLiteral } from '../../../src/config-literal.mts';
import { addEnvFile, envFilesOf } from '../../../src/services/env-files-edit.mts';

describe('addEnvFile', () => {
  it('puts the file before the listed files, so the project env.toml stays last', () => {
    const text = "export default { modules: { env: { files: ['mods/env.toml', 'env.toml'] } } };\n";
    expect(configLiteral(addEnvFile(text, 'apps/status/env.toml'), 'modules')).toEqual({ env: { files: ['apps/status/env.toml', 'mods/env.toml', 'env.toml'] } });
  });

  it('writes a top-level env entry when the project lists no env module', () => {
    const text = 'export default { modules: {} };\n';
    expect(configLiteral(addEnvFile(text, 'apps/status/env.toml'), 'env')).toEqual({ files: ['apps/status/env.toml', 'env.toml'] });
  });
});

describe('envFilesOf', () => {
  it('reads the listed files of modules.env', () => {
    const text = "export default { modules: { env: { files: ['apps/status/env.toml', 'env.toml'] } } };\n";
    expect(envFilesOf(text)).toEqual(['apps/status/env.toml', 'env.toml']);
  });

  it('gives the project env.toml when the config lists no files', () => {
    expect(envFilesOf('export default { modules: {} };\n')).toEqual(['env.toml']);
  });
});
