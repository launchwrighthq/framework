// The TS compiler reads the package source here, so this check is a guard.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIXTURES } from '../support/paths.mts';

type Ts = typeof import('typescript');
/** typescript is CommonJS, so the test loads it through the package's require. */
const ts = createRequire(join(import.meta.dirname, '../../package.json'))('typescript') as Ts;

describe('lw config types', () => {
  it('typechecks the generated fixture and its use: every @ts-expect-error fails, every other line passes', () => {
    const host = { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined };
    const base = ts.getParsedCommandLineOfConfigFile(join(import.meta.dirname, '../../tsconfig.json'), {}, host);
    if (!base) throw new Error('cannot read ts/tsconfig.json');
    const dir = join(FIXTURES, 'golden', 'config-types');
    const program = ts.createProgram([join(dir, 'use.mts')], { ...base.options, composite: false, emitDeclarationOnly: false, noEmit: true, noUnusedLocals: true });
    // The two fixture files only: the typecheck step checks the module source that they import.
    const fixtures = program.getSourceFiles().filter((f) => f.fileName.startsWith(`${dir}/`));
    expect(fixtures.map((f) => f.fileName).sort()).toEqual([join(dir, 'config.gen.mts'), join(dir, 'use.mts')]);
    const found = [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics(), ...fixtures.flatMap((f) => [...program.getSyntacticDiagnostics(f), ...program.getSemanticDiagnostics(f)])];
    const diagnostics = found.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    expect(diagnostics).toEqual([]);
  });
});
