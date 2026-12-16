// Reads and rewrites the frontmatter of guide pages.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parse, parseDocument } from 'yaml';

export interface GuidePage {
  path: string;
  title: string;
  sources: string[];
  synced: { commit: string; hash: string } | null;
  body: string;
}

const SITE = 'docs/site/';
/** The folders that `lw-docs gen` writes. Their pages are not guide pages. */
const GENERATED_DIRS = ['reference/', 'components/', 'examples/'];
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

function fail(path: string, reason: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('docs.frontmatter', `docs.frontmatter: ${path}: ${reason}`, cause === undefined ? undefined : { cause });
}

export function isGuidePath(path: string): boolean {
  if (!path.startsWith(SITE) || !path.endsWith('.md')) return false;
  if (path === `${SITE}index.md` || GENERATED_DIRS.some((dir) => path.startsWith(`${SITE}${dir}`))) return false;
  return !path.slice(SITE.length).split('/').some((part) => part.startsWith('.') || part === 'node_modules');
}

export function guideLink(path: string): string {
  return `/${path.slice(SITE.length).replace(/\.md$/, '').replace(/(^|\/)index$/, '')}`;
}

function splitPage(path: string, text: string): { yaml: string; body: string } {
  const match = FRONTMATTER.exec(text);
  if (match === null) throw fail(path, 'no frontmatter');
  return { yaml: match[1] as string, body: text.slice(match[0].length) };
}

function readSynced(path: string, value: unknown): GuidePage['synced'] {
  if (value === undefined || value === null) return null;
  const synced = value as { commit?: unknown; hash?: unknown };
  if (typeof synced.commit !== 'string' || typeof synced.hash !== 'string') throw fail(path, 'synced needs string commit and hash');
  return { commit: synced.commit, hash: synced.hash };
}

function parsePage(root: string, path: string): GuidePage {
  const { yaml, body } = splitPage(path, readFileSync(join(root, path), 'utf8'));
  let data: { title?: unknown; sources?: unknown; synced?: unknown };
  try {
    data = parse(yaml) ?? {};
  } catch (cause) {
    throw fail(path, 'frontmatter is not valid YAML', cause);
  }
  if (typeof data.title !== 'string') throw fail(path, 'title must be a string');
  const sources = data.sources;
  if (!Array.isArray(sources) || !sources.every((s) => typeof s === 'string')) throw fail(path, 'sources must be a list of strings');
  return { path, title: data.title, sources: sources as string[], synced: readSynced(path, data.synced), body };
}

export function readGuidePages(root: string, files: string[]): GuidePage[] {
  return files.filter(isGuidePath).sort().map((path) => parsePage(root, path));
}

export function writeSynced(root: string, path: string, synced: { commit: string; hash: string }): void {
  const text = readFileSync(join(root, path), 'utf8');
  const match = FRONTMATTER.exec(text);
  if (match === null) throw fail(path, 'no frontmatter');
  const doc = parseDocument(match[1] as string);
  doc.set('synced', synced);
  const head = String(doc).replace(/\n+$/, '');
  writeFileSync(join(root, path), `---\n${head}\n---\n${text.slice(match[0].length)}`);
}
