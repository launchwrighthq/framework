// Renders a named case of the Solid or the React kit to a string on the server, as a document.
import { JSDOM } from 'jsdom';
import { createElement, Fragment, type ReactNode } from 'react';
import { renderToString as reactToString } from 'react-dom/server';
import type { JSX } from 'solid-js';
import { renderToString as solidToString } from 'solid-js/web';

export type Render = (name: string) => Document;

function parse(html: string): Document {
  return new JSDOM(`<!doctype html><body>${html}</body>`).window.document;
}

function caseOf<T>(kit: string, cases: Record<string, () => T>, name: string): () => T {
  const build = cases[name];
  if (build === undefined) throw new Error(`no ${kit} case ${name}`);
  return build;
}

/** The rows of `describe.each`: the server render of the `solid` and the `react` cases. */
export function serverKits(solid: Record<string, () => JSX.Element>, react: Record<string, () => ReactNode>): Array<[string, Render]> {
  return [
    ['solid', (name) => parse(solidToString(caseOf('solid', solid, name)))],
    ['react', (name) => parse(reactToString(createElement(Fragment, null, caseOf('react', react, name)())))],
  ];
}

export function one(doc: Document, selector: string): Element {
  const el = doc.querySelector(selector);
  if (el === null) throw new Error(`no element ${selector} in ${doc.body.innerHTML}`);
  return el;
}

export function byId(doc: Document, id: string | null): Element {
  const el = id === null ? null : doc.getElementById(id);
  if (el === null) throw new Error(`no element with id ${id}`);
  return el;
}
