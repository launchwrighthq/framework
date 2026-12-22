// The static loading screen of the console in index.html. The plugin puts the loader CSS in the
// head and the loader markup in the empty mount element, so the page shows the brand and the ring
// before the JavaScript runs. `ConsoleApp` then renders the same box in its place.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import type { Plugin } from 'vite';
import { type ConsoleLoaderHtml, consoleLoaderHtml, type ConsoleLoaderHtmlOptions } from '../../react/services/loader-static.mts';

export interface ConsoleLoaderOptions extends ConsoleLoaderHtmlOptions {
  /** The `brand-splash.css` of `lw brand build`, relative to the Vite root. Its accent colours the ring until the theme CSS loads. */
  splash?: string;
  /** The id of the mount element. Default `root`. */
  root?: string;
}

/** The page with the loader: the CSS before `</head>`, the markup in the empty mount element. */
export function injectLoader(html: string, loader: ConsoleLoaderHtml, opts: { root: string; splashCss?: string }): string {
  const id = opts.root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const mount = new RegExp(`(<div id="${id}">)\\s*(</div>)`);
  if (!mount.test(html)) {
    throw new LaunchwrightError('console.loader.root', `index.html has no empty <div id="${opts.root}"></div> for the console loader.`, { context: { root: opts.root } });
  }
  if (!html.includes('</head>')) throw new LaunchwrightError('console.loader.head', 'index.html has no </head> for the console loader CSS.');
  const style = `<style data-lw-console-loader>${opts.splashCss ?? ''}${loader.css}</style>`;
  return html.replace('</head>', `${style}\n</head>`).replace(mount, (_m, open: string, close: string) => `${open}${loader.markup}${close}`);
}

async function readSplash(root: string, file: string): Promise<string> {
  const path = resolve(root, file);
  try {
    return await readFile(path, 'utf8');
  } catch (err) {
    throw new LaunchwrightError('console.loader.splash', `The brand splash file ${path} cannot be read. Run lw brand build, or drop the splash option.`, { cause: err, context: { path } });
  }
}

/** The plugin that writes the static loading screen into index.html, in dev and in a build. */
export function consoleLoader(options: ConsoleLoaderOptions = {}): Plugin {
  const loader = consoleLoaderHtml(options);
  let viteRoot = process.cwd();
  return {
    name: 'lw-console:loader',
    configResolved(config) {
      viteRoot = config.root;
    },
    transformIndexHtml: {
      order: 'pre',
      async handler(html) {
        const splashCss = options.splash === undefined ? undefined : await readSplash(viteRoot, options.splash);
        return injectLoader(html, loader, { root: options.root ?? 'root', ...(splashCss !== undefined ? { splashCss } : {}) });
      },
    },
  };
}
