// A module command for the CLI tests of declared needs. It prints what the CLI gives it.
export const needsCommand = {
  name: 'needs',
  summary: 'Print the options that the declared needs give',
  needs: [{ need: 'installedModules', as: 'modules' }, 'schemaSources'],
  subcommands: {
    booted: { app: 'boot', needs: ['installedModules'] },
    dependents: { app: 'register', dependents: true },
    product: { app: 'boot', needs: [], projectProviders: 'all' },
    unknown: { needs: ['noSuchNeed'] },
    early: { needs: ['configRegistry'] },
    tenant: { needs: [] },
  },
  async run(_args, opts) {
    if (_args[0] === 'config') {
      opts.out(opts.config.ci.gate[0].cmd);
      return 0;
    }
    if (_args[0] === 'tenant') {
      const { currentTenant } = await import('@launchwrighthq/db');
      opts.out(String(currentTenant()));
      return 0;
    }
    const { modules, schemaSources, installedModules, app } = opts;
    const out = { modules, schemaSources, installedModules, app: app !== undefined };
    if (_args[0] === 'dependents') out.dependentBooted = globalThis.__lwNeedsUserBooted === true;
    opts.out(JSON.stringify(out));
    return 0;
  },
};
