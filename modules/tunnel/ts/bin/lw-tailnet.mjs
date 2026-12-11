#!/usr/bin/env node
// `lw-tailnet`: the dev tailnet of this machine in any project. The package ships TypeScript
// source, and Node strips no type inside node_modules, so tsx loads the command module.
import { register } from 'tsx/esm/api';

register();
const { lwTailnet } = await import('../src/commands/lw-tailnet.mts');
process.exitCode = await lwTailnet(process.argv.slice(2));
