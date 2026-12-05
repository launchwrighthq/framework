// The server bundle of the web apps whose documents a node app image renders.
import { folderRendersDocuments, folderUsesGeneratedEntries, LaunchwrightError, type WebAppFolder } from '@launchwrighthq/kernel';
import type { DeployApp } from './apps.mts';
import type { CommitTree } from './commit-tree.mts';

/** A served web app whose documents the node app renders, and whether its folder uses the generated entries. */
export interface RenderedWebApp {
  app: DeployApp;
  generated: boolean;
}

async function commitFolder(tree: CommitTree, web: DeployApp): Promise<WebAppFolder> {
  const file = `${web.path}/index.html`;
  const exists = [...tree.files.keys()].some((f) => f.startsWith(`${web.path}/`));
  return { exists, indexHtml: tree.files.has(file) ? await tree.read(file) : undefined };
}

/**
 * The web apps that node app `node` serves and whose documents it renders, by the kernel rule
 * (`folderRendersDocuments`) on the folder at the commit: SSR on for the app or its Mini App, or
 * the generated entries.
 */
export async function renderedWebApps(tree: CommitTree, apps: readonly DeployApp[], node: string): Promise<RenderedWebApp[]> {
  const out: RenderedWebApp[] = [];
  for (const app of apps.filter((a) => a.runtime === 'web' && a.servedBy === node)) {
    const folder = await commitFolder(tree, app);
    if (folderRendersDocuments(folder, app.ssr) || (app.miniApp !== undefined && folderRendersDocuments(folder, app.miniApp.ssr))) {
      out.push({ app, generated: folderUsesGeneratedEntries(folder) });
    }
  }
  return out;
}

/** The app that one `lw build` command names, or '' when it names none and so builds every web app. */
function buildTarget(args: string): string {
  const words = args.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/^["']|["']$/g, ''));
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i] as string;
    if (word === '--mode') i += 1;
    else if (!word.startsWith('-')) return word;
  }
  return '';
}

/**
 * The app of each `lw build` command in the text of a Dockerfile: the app name, or '' for a command
 * that names no app. A line continuation joins two lines, and a comment line counts for nothing.
 */
export function dockerfileBuilds(text: string): string[] {
  const lines = text
    .replace(/\\\r?\n/g, ' ')
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('#'));
  return lines.flatMap((line) => [...line.matchAll(/(?:^|[\s/"'])lw\s+build(?=\s|$|["'])([^&;|]*)/g)].map((m) => buildTarget(m[1] ?? '')));
}

/**
 * The web apps whose folders are inputs of the image of node app `node`: each served app whose
 * documents it renders (`renderedWebApps`), and each served app that a `lw build` line of its
 * Dockerfile builds.
 */
export async function imageWebApps(tree: CommitTree, apps: readonly DeployApp[], node: DeployApp): Promise<DeployApp[]> {
  const file = `${node.path}/Dockerfile`;
  const builds = tree.files.has(file) ? dockerfileBuilds(await tree.read(file)) : [];
  const rendered = new Set((await renderedWebApps(tree, apps, node.name)).map((r) => r.app));
  return apps.filter((a) => rendered.has(a) || (a.runtime === 'web' && a.servedBy === node.name && builds.some((b) => b === '' || b === a.name)));
}

/** The fix of a rendered web app with no `lw build` line in `file`. Only an app with its own entries can turn its documents off with `ssr: false`. */
function bundleFix(web: RenderedWebApp, file: string): string {
  const build = `add RUN lw build ${web.app.name} to ${file}`;
  if (web.generated) return `${build}: its pages use the generated entries, so the server sends their documents also with ssr: false`;
  const app = web.app.ssr?.enabled ?? true;
  const mini = web.app.miniApp?.ssr.enabled === true;
  const where = app && mini ? `app ${web.app.name} and its Mini App` : app ? `app ${web.app.name}` : `the Mini App of app ${web.app.name}`;
  return `${build}, or set ssr: false on ${where}`;
}

/**
 * Throws `deploy.images.ssr_bundle` when the Dockerfile of node app `node` at the commit does not
 * build the server bundle of each web app of `rendered`: it needs a `lw build` command that names
 * the web app or no app.
 */
export async function checkSsrBundle(tree: CommitTree, node: DeployApp, rendered: readonly RenderedWebApp[]): Promise<void> {
  if (rendered.length === 0) return;
  const file = `${node.path}/Dockerfile`;
  const builds = dockerfileBuilds(await tree.read(file));
  const missing = rendered.filter((web) => !builds.some((b) => b === '' || b === web.app.name));
  if (missing.length === 0) return;
  const names = missing.map((web) => web.app.name);
  const fix = missing.map((web) => bundleFix(web, file)).join('; ');
  throw new LaunchwrightError('deploy.images.ssr_bundle', `app ${node.name} renders the documents of web app ${names.join(', ')} on the server, and ${file} builds no server bundle for it: ${fix}`, {
    context: { app: node.name, web: names, file },
  });
}
