#!/usr/bin/env node
// The release notes of a framework tag: the section of that version in the root CHANGELOG.md,
// without its heading. publish.yml gives it to `gh release create`.
//   node --import tsx tools/release/notes.mts <X.Y.Z> [--out <file>]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { CHANGELOG_FILE, headingVersion } from '../../modules/release/ts/src/index.mts';
import { ROOT } from '../repo/framework-config.mts';

/** The body of the `## <version>` section of a changelog text. Throws when the section is missing or empty. */
export function releaseSection(text: string, version: string): string {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => headingVersion(line) === version);
  if (start === -1) throw new LaunchwrightError('release.notes', `${CHANGELOG_FILE} has no section for ${version}`, { context: { version } });
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  const body = (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
  if (body === '') throw new LaunchwrightError('release.notes', `the ${version} section of ${CHANGELOG_FILE} is empty`, { context: { version } });
  return `${body}\n`;
}

function main(argv: string[]): void {
  const [version, flag, out] = argv;
  if (version === undefined || (flag !== undefined && (flag !== '--out' || out === undefined)) || argv.length > 3) {
    throw new LaunchwrightError('release.usage', 'usage: notes.mts <X.Y.Z> [--out <file>]');
  }
  const notes = releaseSection(readFileSync(join(ROOT, CHANGELOG_FILE), 'utf8'), version.replace(/^v/, ''));
  if (out === undefined) process.stdout.write(notes);
  else writeFileSync(out, notes);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
