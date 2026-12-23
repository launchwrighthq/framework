// The stage and the sample parts that the board and page stories share.
import { createElement, type ReactNode } from 'react';
import { useLocation } from '../router.tsx';
import '../css/page.css';
import '../css/read.css';
import '../css/shell.css';
import '../css/sidebar.css';

/**
 * `page` sits in the page box of the shell. `screen` and `sidebar` hold a part that fills the
 * window: the box has a fixed height, and its transform keeps a fixed part inside it.
 */
export type StageBox = 'page' | 'screen' | 'sidebar';

// No cascade layer, so these rules win over the layered console rules in any load order.
const STAGE_CSS = `
.lw-console.lw-console-story { display: block; min-width: 0; min-height: 0; background: none; }
.lw-console-story > .lw-console-page { display: block; padding: 0; }
.lw-console-story[data-box="screen"], .lw-console-story[data-box="sidebar"] { height: 560px; transform: translate(0); }
.lw-console-story[data-box="screen"] { overflow: auto; }
.lw-console-story[data-box="sidebar"] { width: 288px; }
.lw-console-story .lw-console-screen { min-height: 100%; }
.lw-console-story .lw-console-sidebar { height: 100%; }
.lw-console-story .lw-console-last-update { display: inline; }
@media (min-width: 1025px) { .lw-console-story .lw-console-sidebar[data-rail="true"] { width: 64px; } }
`;

/** The root class of the console around a part, which holds the console colours and sizes. */
export function PageStage({ box = 'page', children }: { box?: StageBox; children?: ReactNode }): ReactNode {
  const content = box === 'page' ? createElement('div', { className: 'lw-console-page' }, children) : children;
  // Under 1025 px the sidebar is a drawer, and `open` shows it.
  return createElement('div', { className: 'lw-console lw-console-story', 'data-box': box, 'data-nav': 'open' }, createElement('style', null, STAGE_CSS), content);
}

/** The path of the memory router, so a click on a link shows its effect. */
export function PathLine(): ReactNode {
  const { pathname } = useLocation();
  return createElement('p', null, 'Current path: ', createElement('code', null, pathname));
}

/** A sample call that works, or that the server refuses. */
export const sampleCall = (fails: boolean): Promise<void> => (fails ? Promise.reject(new Error('The server did not answer.')) : Promise.resolve());

export const LONG_TEXT = 'The monthly report of the northern region with every open invoice, every reminder and every note of the last quarter';

const svg = (body: string, width: number, height: number): string =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg>`)}`;

/** A square logo and a wide picture, inline, so a story loads no file. */
export const SAMPLE_LOGO = svg('<rect width="32" height="32" rx="8" fill="#2563eb"/><path d="M9 23 16 8l7 15z" fill="#fff"/>', 32, 32);
export const SAMPLE_PICTURE = svg('<rect width="320" height="180" fill="#bfdbfe"/><circle cx="250" cy="50" r="24" fill="#fde68a"/><path d="M0 180 110 70l70 70 40-36 100 76z" fill="#2563eb"/>', 320, 180);
