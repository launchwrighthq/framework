import type { ModuleSource } from '../../../../docs/sources.mts';

export function alphaWith(commands: string[]): ModuleSource {
  return {
    name: 'alpha',
    dir: '/repo/modules/alpha',
    summary: 'Alpha fixture module',
    role: 'shared',
    requires: [],
    optional: [],
    languages: ['ts'],
    tables: [],
    commands,
    env: [],
    readme: '',
    configFile: null,
  };
}
