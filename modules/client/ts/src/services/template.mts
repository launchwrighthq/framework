// The document template of a server render: the built `index.html` of the web app, split at its
// three markers. The renderer fills the head marker, the body marker and the scripts marker.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { escapeHtml } from '@launchwrighthq/kernel/html';

export const SSR_MARKERS = { head: '<!--ssr-head-->', body: '<!--ssr-body-->', scripts: '<!--ssr-scripts-->' } as const;

/** The template of an app with no `index.html`. */
export const FRAMEWORK_TEMPLATE =
  '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><!--ssr-head--></head><body><!--ssr-body--><!--ssr-scripts--></body></html>';

/** A template split at its markers: before the head marker, then before the body marker, then before the scripts marker, then the rest. */
export interface DocumentTemplate {
  readonly source: string;
  readonly parts: readonly [string, string, string, string];
}

/** What the renderer puts into a template. */
export interface TemplateFill {
  /** Attributes of `<html>`. A value replaces the attribute of the template; undefined removes it. */
  htmlAttrs: Readonly<Record<string, string | undefined>>;
  /** HTML right after `<head>`, before every tag of the template head. */
  headStart: string;
  /** HTML at the head marker. */
  head: string;
  /** HTML at the scripts marker. */
  scripts: string;
}

/** The document around the body marker. The renderer writes the app markup and the payload between them. */
export interface FilledTemplate {
  beforeBody: string;
  afterBody: string;
}

function markerError(source: string, missing: string): LaunchwrightError {
  return new LaunchwrightError(
    'client.template.marker',
    `The document template needs ${SSR_MARKERS.head}, ${SSR_MARKERS.body} and ${SSR_MARKERS.scripts} in that order, once each. ${missing}`,
    { context: { missing, length: source.length } },
  );
}

/** Splits a template at its markers. Throws `client.template.marker` for a missing, repeated or misplaced marker. */
export function splitTemplate(source: string): DocumentTemplate {
  const parts: string[] = [];
  let rest = source;
  for (const marker of [SSR_MARKERS.head, SSR_MARKERS.body, SSR_MARKERS.scripts]) {
    const at = rest.indexOf(marker);
    if (at === -1) throw markerError(source, `${marker} is missing or out of order.`);
    parts.push(rest.slice(0, at));
    rest = rest.slice(at + marker.length);
  }
  parts.push(rest);
  for (const marker of Object.values(SSR_MARKERS)) {
    if (parts.some((part) => part.includes(marker))) throw markerError(source, `${marker} appears more than once.`);
  }
  return { source, parts: parts as [string, string, string, string] };
}

const HTML_TAG = /<html\b[^>]*>/i;
const HEAD_TAG = /<head\b[^>]*>/i;

function attrPattern(name: string): RegExp {
  return new RegExp(`\\s${name.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+))?(?=[\\s/>])`, 'gi');
}

/** The `<html>` tag with the attributes of `attrs` replaced or removed. */
function htmlTag(tag: string, attrs: TemplateFill['htmlAttrs']): string {
  let out = tag;
  for (const name of Object.keys(attrs)) out = out.replace(attrPattern(name), '');
  const added = Object.entries(attrs)
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .map(([name, value]) => ` ${name}="${escapeHtml(value)}"`)
    .join('');
  return out.replace(/\s*>$/, `${added}>`);
}

/** The template with the fill around the body marker. Throws `client.template.marker` when the head part has no `<html>` or `<head>` tag. */
export function fillTemplate(template: DocumentTemplate, fill: TemplateFill): FilledTemplate {
  const [top, head, body, end] = template.parts;
  const html = HTML_TAG.exec(top);
  if (html === null) throw markerError(template.source, 'No <html> tag comes before the head marker.');
  const withHtml = `${top.slice(0, html.index)}${htmlTag(html[0], fill.htmlAttrs)}${top.slice(html.index + html[0].length)}`;
  const headTag = HEAD_TAG.exec(withHtml);
  if (headTag === null) throw markerError(template.source, 'No <head> tag comes before the head marker.');
  const at = headTag.index + headTag[0].length;
  return {
    beforeBody: `${withHtml.slice(0, at)}${fill.headStart}${withHtml.slice(at)}${fill.head}${head}`,
    afterBody: `${body}${fill.scripts}${end}`,
  };
}
