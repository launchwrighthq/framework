import { describe, expect, it } from 'vitest';
import { misplacedEnvFiles } from '../../../src/services/misplaced.mts';

const ROOT = '/project';
const finding = (path: string, folders: string): string =>
  `${path} env.file.misplaced the file is outside the folders that lw env check covers (${folders}); move it into one of them, delete it, or name its folder in lw env check DIR`;

describe('misplacedEnvFiles', () => {
  it('names each env file outside the covered folders, in path order', () => {
    const files = ['web/.env', 'apps/api/.env.local.example', '.env.example', 'apps/api/.env.local'];
    expect(misplacedEnvFiles(ROOT, [ROOT], files)).toEqual([
      finding('apps/api/.env.local', '.'),
      finding('apps/api/.env.local.example', '.'),
      finding('web/.env', '.'),
    ]);
  });

  it('passes an env file in any covered folder, relative or absolute', () => {
    const files = ['.env.example', 'apps/api/.env.example', 'web/.env.ci.example'];
    expect(misplacedEnvFiles(ROOT, [ROOT, 'apps/api', '/project/web'], files)).toEqual([]);
  });

  it('names every covered folder in the finding', () => {
    expect(misplacedEnvFiles(ROOT, [ROOT, '/project/apps/api'], ['web/.env.local'])).toEqual([finding('web/.env.local', '., apps/api')]);
  });

  it('counts every file name that starts with .env', () => {
    const files = ['web/.envrc', 'web/.env-prod', 'web/.env_local'];
    expect(misplacedEnvFiles(ROOT, [ROOT], files)).toEqual([finding('web/.env-prod', '.'), finding('web/.env_local', '.'), finding('web/.envrc', '.')]);
  });

  it('leaves out a file whose name does not start with .env', () => {
    const files = ['web/env.toml', 'web/app.env', 'web/.env.d/token'];
    expect(misplacedEnvFiles(ROOT, [ROOT], files)).toEqual([]);
  });
});
