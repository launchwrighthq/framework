// The page anatomy of every guide page: Introduction first, Reference last, a table of
// contents, fixed anchors, two callout kinds, a sidebar entry and an H1 equal to the title.
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { guideLink, readGuidePages, type GuidePage } from '../../../docs/frontmatter.mts';
import { trackedFiles } from '../../../docs/git.mts';
import { ROOT } from '../../../repo/framework-config.mts';

interface Heading {
  level: number;
  text: string;
  id: string | null;
}

const PAGES = readGuidePages(ROOT, trackedFiles(ROOT));
// Release Notes and Upgrade Guide describe the framework as a whole.
const EXEMPT = 'docs/site/prologue/';
const ANCHOR = /\s+\{#([a-z0-9]+(?:-[a-z0-9]+)*)\}$/;
const FENCE = /^(```|~~~)/;

function proseLines(body: string): string[] {
  let inFence = false;
  return body.split('\n').filter((line) => {
    if (FENCE.test(line)) inFence = !inFence;
    else if (!inFence) return true;
    return false;
  });
}

function headings(body: string): Heading[] {
  return proseLines(body).flatMap((line) => {
    const match = /^(#{2,3}) (.+)$/.exec(line);
    if (match === null) return [];
    const anchor = ANCHOR.exec(match[2] as string);
    const text = (match[2] as string).replace(ANCHOR, '').trim();
    return [{ level: (match[1] as string).length, text, id: anchor === null ? null : (anchor[1] as string) }];
  });
}

function h1(body: string): string | undefined {
  const line = proseLines(body).find((candidate) => candidate.startsWith('# '));
  return line?.slice(2).replace(ANCHOR, '').trim();
}

interface TocEntry {
  depth: number;
  id: string;
}

/** The list items between the H1 and the first H2. Two spaces of indent are one level. */
function tocEntries(body: string): TocEntry[] {
  const lines = proseLines(body);
  const start = lines.findIndex((line) => line.startsWith('# '));
  const end = lines.findIndex((line) => line.startsWith('## '));
  return lines.slice(start + 1, end === -1 ? undefined : end).flatMap((line) => {
    const match = /^( *)- \[[^\]]*\]\(#([^)\s]+)\)/.exec(line);
    return match === null ? [] : [{ depth: (match[1] as string).length / 2, id: match[2] as string }];
  });
}

function tocIds(body: string): Set<string> {
  return new Set(tocEntries(body).map((entry) => entry.id));
}

function anchorIds(body: string): Set<string> {
  return new Set(headings(body).flatMap((h) => (h.id === null ? [] : [h.id])));
}

/** The id of each heading, with its level and the id of the H2 above it. */
function outline(body: string): Map<string, { level: number; parent: string | null }> {
  const out = new Map<string, { level: number; parent: string | null }>();
  let h2: string | null = null;
  for (const h of headings(body)) {
    if (h.id === null) continue;
    if (h.level === 2) h2 = h.id;
    out.set(h.id, { level: h.level, parent: h.level === 3 ? h2 : null });
  }
  return out;
}

function nestingProblems(page: GuidePage): string[] {
  const tree = outline(page.body);
  let tocH2: string | null = null;
  return tocEntries(page.body).flatMap((entry) => {
    if (entry.depth === 0) tocH2 = entry.id;
    const node = tree.get(entry.id);
    if (node === undefined) return [];
    if (entry.depth !== node.level - 2) return [`#${entry.id} is an H${node.level} at depth ${entry.depth} of the table of contents`];
    if (node.level === 3 && node.parent !== tocH2) return [`#${entry.id} nests under #${tocH2} in the table of contents and under #${node.parent} in the page`];
    return [];
  });
}

/** The guide page path that a link names, or null for a link that leaves the guide pages. */
function linkTarget(from: string, href: string): string | null {
  if (href === '' || /^[a-z]+:/.test(href)) return null;
  const path = href.startsWith('/') ? `docs/site${href}` : posix.join(posix.dirname(from), href);
  return path.endsWith('.md') ? path : `${path}.md`;
}

function linkProblems(page: GuidePage, anchors: Map<string, Set<string>>): string[] {
  return proseLines(page.body).flatMap((line) =>
    [...line.matchAll(/\]\(([^)\s#]*)#([^)\s]+)\)/g)].flatMap((m) => {
      const target = linkTarget(page.path, m[1] as string);
      const ids = target === null ? undefined : anchors.get(target);
      return ids === undefined || ids.has(m[2] as string) ? [] : [`${m[1]}#${m[2]} names no anchor of ${target}`];
    }),
  );
}

function sidebarLinks(): Set<string> {
  const links = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (typeof node === 'object' && node !== null) {
      const { link, items } = node as { link?: unknown; items?: unknown };
      if (typeof link === 'string') links.add(link);
      walk(items);
    }
  };
  walk(JSON.parse(readFileSync(join(ROOT, 'docs/site/sidebar.json'), 'utf8')));
  return links;
}

function problemsOf(pages: GuidePage[], check: (page: GuidePage) => string[]): string[] {
  return pages.flatMap((page) => check(page).map((problem) => `${page.path}: ${problem}`));
}

const tracked = PAGES.filter((page) => !page.path.startsWith(EXEMPT));

describe('guide pages', () => {
  it('opens with an Introduction section', () => {
    const first = (page: GuidePage): string[] => {
      const text = headings(page.body).find((h) => h.level === 2)?.text;
      return text === 'Introduction' ? [] : [`the first H2 is ${text ?? 'missing'}, not Introduction`];
    };
    expect(problemsOf(tracked, first)).toEqual([]);
  });

  it('ends with a Reference section', () => {
    const last = (page: GuidePage): string[] => {
      const text = headings(page.body).filter((h) => h.level === 2).at(-1)?.text;
      return text === 'Reference' ? [] : [`the last H2 is ${text ?? 'missing'}, not Reference`];
    };
    expect(problemsOf(tracked, last)).toEqual([]);
  });

  it('links every H2 and H3 from the table of contents', () => {
    const missing = (page: GuidePage): string[] => {
      const toc = tocIds(page.body);
      return headings(page.body).flatMap((h) => (h.id === null || toc.has(h.id) ? [] : [`the table of contents has no link to #${h.id}`]));
    };
    expect(problemsOf(PAGES, missing)).toEqual([]);
  });

  it('points every table of contents link at a heading', () => {
    const dangling = (page: GuidePage): string[] => {
      const ids = anchorIds(page.body);
      return tocEntries(page.body).flatMap((entry) => (ids.has(entry.id) ? [] : [`the table of contents links #${entry.id}, which no heading has`]));
    };
    expect(problemsOf(PAGES, dangling)).toEqual([]);
  });

  it('nests the table of contents like the headings', () => {
    expect(problemsOf(PAGES, nestingProblems)).toEqual([]);
  });

  it('resolves every anchor link to another guide page', () => {
    const anchors = new Map(PAGES.map((page) => [page.path, anchorIds(page.body)]));
    expect(problemsOf(PAGES, (page) => linkProblems(page, anchors))).toEqual([]);
  });

  it('gives every H2 and H3 an anchor', () => {
    const bare = (page: GuidePage): string[] => headings(page.body).flatMap((h) => (h.id === null ? [`"${h.text}" has no {#kebab-id}`] : []));
    expect(problemsOf(PAGES, bare)).toEqual([]);
  });

  it('refuses a duplicate anchor in one page', () => {
    const duplicates = (page: GuidePage): string[] => {
      const ids = headings(page.body).flatMap((h) => (h.id === null ? [] : [h.id]));
      return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))].map((id) => `#${id} is used twice`);
    };
    expect(problemsOf(PAGES, duplicates)).toEqual([]);
  });

  it('uses only the NOTE and WARNING callouts', () => {
    const callouts = (page: GuidePage): string[] =>
      proseLines(page.body).flatMap((line) => {
        const kind = /^>\s*\[!(\w+)\]/.exec(line)?.[1];
        return kind === undefined || kind === 'NOTE' || kind === 'WARNING' ? [] : [`callout [!${kind}] is not NOTE or WARNING`];
      });
    expect(problemsOf(PAGES, callouts)).toEqual([]);
  });

  it('finds every guide page in the sidebar', () => {
    const links = sidebarLinks();
    const absent = (page: GuidePage): string[] => (links.has(guideLink(page.path)) ? [] : [`docs/site/sidebar.json has no link ${guideLink(page.path)}`]);
    expect(problemsOf(PAGES, absent)).toEqual([]);
  });

  it('matches the H1 to the title', () => {
    const title = (page: GuidePage): string[] => (h1(page.body) === page.title ? [] : [`the H1 "${h1(page.body) ?? ''}" differs from the title "${page.title}"`]);
    expect(problemsOf(PAGES, title)).toEqual([]);
  });
});
