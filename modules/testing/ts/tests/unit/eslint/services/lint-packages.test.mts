import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { describe, expect, it } from 'vitest';
import { importLintPackage, LINT_INSTALL } from '../../../../src/eslint/services/lint-packages.mts';

describe('importLintPackage', () => {
  it('gives the module when the import resolves', async () => {
    expect(await importLintPackage('lw test lint', async () => 'loaded')).toBe('loaded');
  });

  it('names the install command when a lint package is missing', async () => {
    const missing = Object.assign(new Error("Cannot find package '@vitest/eslint-plugin'"), { code: 'ERR_MODULE_NOT_FOUND' });
    const err = await importLintPackage('@launchwrighthq/testing/eslint', () => Promise.reject(missing)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect((err as LaunchwrightError).code).toBe('testing.eslint');
    expect((err as LaunchwrightError).message).toContain(LINT_INSTALL);
    expect((err as LaunchwrightError).cause).toBe(missing);
  });

  it('lets any other import error go up unchanged', async () => {
    const broken = new SyntaxError('Unexpected token');
    await expect(importLintPackage('lw test lint', () => Promise.reject(broken))).rejects.toBe(broken);
  });
});
