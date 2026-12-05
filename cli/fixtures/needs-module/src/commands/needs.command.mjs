// A module command for the CLI tests of declared needs. It prints what the CLI gives it.
export const needsCommand = {
  name: 'needs',
  summary: 'Print the options that the declared needs give',
  needs: [{ need: 'installedModules', as: 'modules' }, 'schemaSources'],
  subcommands: {
    booted: { app: 'boot', needs: ['installedModules'] },
    unknown: { needs: ['noSuchNeed'] },
    early: { needs: ['configRegistry'] },
  },
  async run(_args, opts) {
    const { modules, schemaSources, installedModules, app } = opts;
    opts.out(JSON.stringify({ modules, schemaSources, installedModules, app: app !== undefined }));
    return 0;
  },
};
