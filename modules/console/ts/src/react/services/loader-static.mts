// The static form of the console loading screen, for index.html before the JavaScript runs. It
// writes the markup of `LoadingScreen` with the `data-static` mark, so React takes over the same
// box. It imports no React, so the Vite plugin runs it in Node. The browser bundle never imports
// this file, so its kernel import stays out of that bundle.
import { createHash } from 'node:crypto';
import { escapeHtml } from '@launchwrighthq/kernel/html';
import { EN } from './i18n.mts';
import { LOADER_CSS } from './loader-css.mts';
import { THEME_KEY } from './theme-key.mts';

/** A brand of the static screen: the name, and the URL of a square logo image. */
export interface ConsoleLoaderBrand {
  readonly name: string;
  readonly logo?: string;
}

export interface ConsoleLoaderHtmlOptions {
  /** The name, or the name and a logo. Give the `brand` of `ConsoleApp`, so the brand does not change when React takes over. */
  brand?: string | ConsoleLoaderBrand;
  /** The status line. Default: the English `console.shell.loading`. */
  label?: string;
}

/** The CSS for a `<style>` tag and the script for a `<script>` tag in the head, and the markup for the mount element. */
export interface ConsoleLoaderHtml {
  readonly css: string;
  readonly markup: string;
  /** Puts the stored theme choice on `<html>` before the first paint. Not a module, so it blocks the paint. */
  readonly script: string;
  /** The `script-src` source of `script` for a strict content security policy, `'sha256-<hash>'`. */
  readonly scriptHash: string;
}

const THEME_SCRIPT = `try{var t=localStorage.getItem(${JSON.stringify(THEME_KEY)});if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){console.warn("The console cannot read its theme choice from localStorage",e)}`;
const THEME_SCRIPT_HASH = `'sha256-${createHash('sha256').update(THEME_SCRIPT, 'utf8').digest('base64')}'`;

function brandMarkup(brand: string | ConsoleLoaderBrand | undefined): string {
  const { name, logo } = typeof brand === 'string' ? { name: brand, logo: undefined } : (brand ?? { name: '', logo: undefined });
  if (name === '') return '';
  const mark =
    logo === undefined
      ? `<span class="lw-console-loader-mark" aria-hidden="true">${escapeHtml(name.slice(0, 1).toUpperCase())}</span>`
      : `<img class="lw-console-loader-mark" src="${escapeHtml(logo)}" alt="">`;
  return `<div class="lw-console-loader-brand">${mark}<span class="lw-console-loader-name">${escapeHtml(name)}</span></div>`;
}

/** The loading screen as static HTML and CSS. The ring and the line show after 200 ms, by CSS alone. */
export function consoleLoaderHtml(options: ConsoleLoaderHtmlOptions = {}): ConsoleLoaderHtml {
  const label = options.label ?? EN['console.shell.loading'] ?? 'Loading';
  const markup = [
    '<main class="lw-console-loader" data-static="true" aria-busy="true">',
    '<div class="lw-console-loader-column" role="status">',
    brandMarkup(options.brand),
    '<span class="lw-console-loader-ring" aria-hidden="true"></span>',
    `<p class="lw-console-loader-text">${escapeHtml(label)}</p>`,
    '</div>',
    '</main>',
  ].join('');
  return { css: LOADER_CSS, markup, script: THEME_SCRIPT, scriptHash: THEME_SCRIPT_HASH };
}
