// Whether the serving node app renders the documents of a web app. `lw build`, `lw dev` and the
// client binding take the same decision from the app folder, with no Vite config load.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { ResolvedSsr } from './apps.mts';

/** The URL of the generated client entry in `index.html`. */
export const CLIENT_ENTRY_URL = '/@lw/client-entry';

/** A URL with a scheme, or one that starts with `//`: a file of another origin. */
const OTHER_ORIGIN = /^(?:[a-z][\w+.-]*:|\/\/)/i;

/** True when `html` loads a module script of the app: a `<script type="module" src>` with a path in the app, other than the generated entry. */
export function ownModuleScript(html: string): boolean {
  const tags = html.replace(/<!--[\s\S]*?-->/g, '').match(/<script\b[^>]*>/gi) ?? [];
  return tags.some((tag) => {
    if (!/\btype\s*=\s*["']?module["'\s>]/i.test(tag)) return false;
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    return src !== undefined && src !== CLIENT_ENTRY_URL && !OTHER_ORIGIN.test(src);
  });
}

/** A web app folder as its reader finds it: on disk, or in the files of a git commit. */
export interface WebAppFolder {
  exists: boolean;
  /** The text of its `index.html`, or undefined when the folder has none. */
  indexHtml: string | undefined;
}

/** True when web app folder `folder` uses the generated entries: the folder exists, and its `index.html`, when present, loads no own module script. */
export function folderUsesGeneratedEntries(folder: WebAppFolder): boolean {
  return folder.exists && (folder.indexHtml === undefined || !ownModuleScript(folder.indexHtml));
}

function readWebAppFolder(dir: string): WebAppFolder {
  const file = join(dir, 'index.html');
  return { exists: existsSync(dir), indexHtml: existsSync(file) ? readFileSync(file, 'utf8') : undefined };
}

/** True when the web app in folder `dir` on disk uses the generated entries (`folderUsesGeneratedEntries`). */
export function usesGeneratedEntries(dir: string): boolean {
  return folderUsesGeneratedEntries(readWebAppFolder(dir));
}

/**
 * True when the serving node app renders the documents of the web app in `folder`: with `ssr` on,
 * or on the generated entries. Their server bundle sends a page with SSR off as the document with
 * its `fallback`, and a group or a page with `ssr: true` still renders. `ssr` is the switch of the
 * app or of its Mini App. `lw deploy` passes the folder of a git commit.
 */
export function folderRendersDocuments(folder: WebAppFolder, ssr: ResolvedSsr | undefined): boolean {
  return (ssr?.enabled ?? true) || folderUsesGeneratedEntries(folder);
}

/** `folderRendersDocuments` for web app `app` of project `root`, with its folder read from disk. */
export function rendersDocuments(root: string, app: { path: string }, ssr: ResolvedSsr | undefined): boolean {
  return folderRendersDocuments(readWebAppFolder(resolve(root, app.path)), ssr);
}
