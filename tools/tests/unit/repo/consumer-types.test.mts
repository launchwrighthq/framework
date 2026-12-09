import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../release/pack.mjs';
import { PEER_IMPORT_ALLOW } from '../../../repo/check-imports.mjs';
import { sortErrors } from '../../../repo/consumer-types.mjs';

interface Manifest {
  name: string;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

// One file of the register, its package and one optional peer of that package.
const listed = (PEER_IMPORT_ALLOW as string[]).find((file) => file.startsWith('modules/')) as string;
const source = listed.split('/').slice(0, 3).join('/');
const inPackage = listed.slice(source.length + 1);
const manifest = JSON.parse(readFileSync(join(ROOT, source, 'package.json'), 'utf8')) as Manifest;
const peer = Object.entries(manifest.peerDependenciesMeta ?? {}).find(([, meta]) => meta.optional === true)?.[0] as string;
const packages = [{ name: manifest.name, source }];

function missing(file: string, specifier: string): string {
  return `node_modules/${manifest.name}/${file}(4,33): error TS2307: Cannot find module '${specifier}' or its corresponding type declarations.`;
}

describe('sortErrors', () => {
  it('counts a missing optional peer in a file of the register, with its detail lines', () => {
    expect(sortErrors(`${missing(inPackage, peer)}\n  There are types at another path.`, packages)).toEqual({ known: 1, errors: '' });
  });

  it('keeps a missing optional peer in a file outside the register', () => {
    const line = missing('src/not-in-the-register.mts', peer);
    expect(sortErrors(line, packages)).toEqual({ known: 0, errors: line });
  });

  it('keeps a missing package that is no optional peer', () => {
    const line = missing(inPackage, 'not-a-peer-of-the-package');
    expect(sortErrors(line, packages)).toEqual({ known: 0, errors: line });
  });

  it('keeps an error of another file with its detail lines', () => {
    const other = `node_modules/${manifest.name}/src/another-file.mts(9,3): error TS2375: Type 'A' is not assignable to type 'B'.\n  Types of property 'x' are incompatible.`;
    expect(sortErrors(`${missing(inPackage, peer)}\n${other}`, packages)).toEqual({ known: 1, errors: other });
  });

  it('drops a later error of a file that holds a registered missing peer', () => {
    const follows = `node_modules/${manifest.name}/${inPackage}(9,3): error TS18046: 'metrics' is of type 'unknown'.`;
    expect(sortErrors(`${follows}\n${missing(inPackage, peer)}`, packages)).toEqual({ known: 1, errors: '' });
  });
});
