// The builds that a node app image holds for the web apps it serves: the server bundle of each
// web app whose documents it renders, and the build of a client-rendered app.
import { dockerInstructions, folderRendersDocuments, folderUsesGeneratedEntries, LaunchwrightError, type WebAppFolder } from '@launchwrighthq/kernel';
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

/**
 * The client-rendered web app whose build node app `node` serves: the first web app of `node`,
 * when the node app renders the documents of none of its web apps (`renderedWebApps`) and the
 * commit holds the folder of the app. So the app has `ssr: false` and its own module script in
 * `index.html`.
 */
export async function clientWebApp(tree: CommitTree, apps: readonly DeployApp[], node: string): Promise<DeployApp | undefined> {
  const web = apps.find((a) => a.runtime === 'web' && a.servedBy === node);
  if (web === undefined) return undefined;
  if ((await renderedWebApps(tree, apps, node)).length > 0) return undefined;
  return (await commitFolder(tree, web)).exists ? web : undefined;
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

/** The command lines of a Dockerfile: each instruction, and each line of a heredoc script with no comment line. */
function commandLines(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const found = dockerInstructions(text);
  return found.flatMap((instruction, i) => {
    if (!instruction.text.includes('<<')) return [instruction.text];
    const script = lines.slice(instruction.line, (found[i + 1]?.line ?? lines.length + 1) - 1).join('\n');
    return [instruction.text, ...script.replace(/\\\n/g, ' ').split('\n').filter((line) => !line.trimStart().startsWith('#'))];
  });
}

/**
 * The app of each `lw build` command in the text of a Dockerfile: the app name, or '' for a command
 * that names no app. A line continuation joins two lines, and a comment line counts for nothing.
 */
export function dockerfileBuilds(text: string): string[] {
  return commandLines(text).flatMap((line) => [...line.matchAll(/(?:^|[\s/"'])lw\s+build(?=\s|$|["'])([^&;|]*)/g)].map((m) => buildTarget(m[1] ?? '')));
}

/**
 * The source and destination paths of each `COPY` instruction in the text of a Dockerfile, with
 * no flag, no quote, no leading `./` and no trailing `/`. The JSON form counts too.
 */
export function dockerfileCopies(text: string): string[] {
  return dockerInstructions(text).flatMap(({ text: line }) => {
    const found = /^\s*COPY\s+(.*)$/i.exec(line);
    if (found === null) return [];
    return (found[1] as string)
      .split(/[\s,[\]]+/)
      .map((word) => word.replace(/^["']|["']$/g, ''))
      .filter((word) => word !== '' && !word.startsWith('--'))
      .map((word) => word.replace(/^\.\//, '').replace(/\/+$/, ''));
  });
}

/**
 * The web apps whose folders are inputs of the image of node app `node`: each served app whose
 * documents it renders (`renderedWebApps`), and each served app that a `lw build` line of its
 * Dockerfile builds. `file` is the Dockerfile of the app, default `<app path>/Dockerfile`.
 */
export async function imageWebApps(tree: CommitTree, apps: readonly DeployApp[], node: DeployApp, file = `${node.path}/Dockerfile`): Promise<DeployApp[]> {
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
 * The folders that are inputs of the image of node app `node`: the web apps of `imageWebApps`, and
 * the client-rendered web app whose build the node app serves. `file` is the Dockerfile of the app,
 * default `<app path>/Dockerfile`.
 */
export async function servedFolders(tree: CommitTree, apps: readonly DeployApp[], node: DeployApp, file = `${node.path}/Dockerfile`): Promise<string[]> {
  const built = await clientWebApp(tree, apps, node.name);
  return [...new Set([...(await imageWebApps(tree, apps, node, file)), ...(built === undefined ? [] : [built])].map((a) => a.path))];
}

/**
 * Throws `deploy.images.ssr_bundle` when the Dockerfile of node app `node` at the commit does not
 * build the server bundle of each web app of `rendered`: it needs a `lw build` command that names
 * the web app or no app. `file` is the Dockerfile of the app, default `<app path>/Dockerfile`.
 */
export async function checkSsrBundle(tree: CommitTree, node: DeployApp, rendered: readonly RenderedWebApp[], file = `${node.path}/Dockerfile`): Promise<void> {
  if (rendered.length === 0) return;
  const builds = dockerfileBuilds(await tree.read(file));
  const missing = rendered.filter((web) => !builds.some((b) => b === '' || b === web.app.name));
  if (missing.length === 0) return;
  const names = missing.map((web) => web.app.name);
  const fix = missing.map((web) => bundleFix(web, file)).join('; ');
  throw new LaunchwrightError('deploy.images.ssr_bundle', `app ${node.name} renders the documents of web app ${names.join(', ')} on the server, and ${file} builds no server bundle for it: ${fix}`, {
    context: { app: node.name, web: names, file },
  });
}

/** The folders that hold the build of web app `web`: `<web app>/dist` of a plain Vite build, and the output of `lw build`. */
function buildFolders(web: DeployApp): string[] {
  return [`${web.path}/dist`, `dist/${web.name}/client`, `dist/${web.name}`];
}

/**
 * Throws `deploy.images.web_build` when the Dockerfile of node app `node` at the commit holds no
 * build of the client-rendered web app `web`: it needs a `lw build` command that names the web app
 * or no app, or a `COPY` of `<web app>/dist` or of `dist/<web app>`. `file` is the Dockerfile of
 * the app, default `<app path>/Dockerfile`.
 */
export async function checkWebBuild(tree: CommitTree, node: DeployApp, web: DeployApp | undefined, file = `${node.path}/Dockerfile`): Promise<void> {
  if (web === undefined) return;
  const text = await tree.read(file);
  if (dockerfileBuilds(text).some((b) => b === '' || b === web.name)) return;
  const folders = buildFolders(web);
  if (dockerfileCopies(text).some((path) => folders.some((f) => path === f || path.endsWith(`/${f}`)))) return;
  throw new LaunchwrightError(
    'deploy.images.web_build',
    `app ${node.name} serves the build of web app ${web.name}, and ${file} holds no build of it: add RUN lw build ${web.name} to ${file}, or a COPY of ${web.path}/dist from the stage that builds it`,
    { context: { app: node.name, web: web.name, file } },
  );
}
