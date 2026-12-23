#!/usr/bin/env node
// Fails when a file imports a package that its own package.json does not declare. The root
// node_modules holds no hoisted package, but a stale install can still hold one, and then the
// missing declaration shows only in a fresh install. This check reads the source, not node_modules.
//   node tools/repo/check-imports.mjs
// Each JS or TS file belongs to the nearest workspace package above it. A file under modules/<m>/
// outside every package (a fixture app) belongs to modules/<m>/ts. Any other file belongs to the
// root package.
// The check reads static imports, exports with `from`, `import()` and `require()` with a string,
// through the TypeScript parser, so a code sample inside a string does not count.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { builtinModules, createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const CODE = /\.(m?[jt]s|[jt]sx|cjs|cts)$/;
/** Folders that hold no code of the package: installs, builds, and templates for a new project. */
const SKIP = new Set(['node_modules', 'dist', 'stubs', 'skeleton', 'docs']);
/**
 * Root folders outside the check. `lw add app --template` copies `templates` into a project, which
 * declares their imports. `private` is the notes repository of the owner, with no framework code.
 */
const ROOT_SKIP = ['templates', 'private'];

/** The `packages:` globs of pnpm-workspace.yaml. */
function workspaceGlobs(root) {
  const globs = [];
  let inPackages = false;
  for (const line of readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8').split('\n')) {
    if (/^packages:\s*$/.test(line)) {
      inPackages = true;
      continue;
    }
    if (!inPackages) continue;
    const item = /^\s+-\s+['"]?([^'"#]+?)['"]?\s*$/.exec(line);
    if (item) globs.push(item[1]);
    else if (/^\S/.test(line)) inPackages = false;
  }
  return globs;
}

function isDir(path) {
  return existsSync(path) && statSync(path).isDirectory();
}

function expand(dir, segments) {
  if (segments.length === 0) return [dir];
  const [first, ...rest] = segments;
  const next = first === '*' ? (isDir(dir) ? readdirSync(dir).map((n) => join(dir, n)).filter(isDir).sort() : []) : [join(dir, first)].filter(isDir);
  return next.flatMap((d) => expand(d, rest));
}

/** The folder of each workspace package, the root first. */
export function packageDirs(root) {
  const dirs = [root];
  for (const glob of workspaceGlobs(root)) {
    for (const d of expand(root, glob.replace(/\/+$/, '').split('/'))) if (existsSync(join(d, 'package.json'))) dirs.push(d);
  }
  return dirs;
}

function declared(dir) {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const names = new Set([pkg.name, ...['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].flatMap((k) => Object.keys(pkg[k] ?? {}))]);
  return { name: pkg.name ?? relative(dirname(dir), dir), names };
}

/**
 * The code files of one package, without the folders of nested packages. In a workspace package,
 * `fixtures/` holds trees that a test reads as data or links into a project of its own (the bad
 * modules of `lw module check`). In the root package, `fixtures/` sits beside a module's `ts/` and
 * resolves through the root, so it counts.
 */
function codeFiles(dir, packages, skipFixtures, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || SKIP.has(entry.name) || (skipFixtures && entry.name === 'fixtures')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!packages.has(path)) codeFiles(path, packages, skipFixtures, out);
    } else if (CODE.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(path);
    }
  }
  return out;
}

/** The package name of a bare specifier, or null for a relative, absolute, builtin or virtual one. */
export function packageOf(specifier) {
  if (/^[./]/.test(specifier) || specifier.startsWith('node:') || specifier.startsWith('#') || specifier.includes(':')) return null;
  const name = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
  if (builtinModules.includes(name)) return null;
  return name;
}

/** The string specifiers of the imports of one file. With `types`, also each `typeof import('x')`. */
export function importsOf(ts, file, text, types = false) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, file.endsWith('x') ? ts.ScriptKind.TSX : undefined);
  const out = [];
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      out.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.arguments.length > 0 && ts.isStringLiteralLike(node.arguments[0])) {
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')) out.push(node.arguments[0].text);
    } else if (types && ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      out.push(node.argument.literal.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

/**
 * The package of a file under `modules/<m>/` outside every workspace package, such as a fixture
 * app in `modules/<m>/fixtures/`: `modules/<m>/ts`, whose packages its build resolves from. Null
 * for any other file, which belongs to the root package.
 */
function moduleOwner(root, file) {
  const parts = relative(root, file).split(sep);
  if (parts[0] !== 'modules' || parts.length < 3) return null;
  const pkg = join(root, 'modules', parts[1], 'ts');
  return existsSync(join(pkg, 'package.json')) ? pkg : null;
}

/**
 * Every import of a package that the importing file's package does not declare, as
 * `{ file, specifier, owner }` with `file` relative to `root`.
 */
export function undeclaredImports(root, ts) {
  const dirs = packageDirs(root);
  const packages = new Set([...dirs, ...ROOT_SKIP.map((name) => join(root, name))]);
  const findings = [];
  for (const dir of dirs) {
    for (const file of codeFiles(dir, packages, dir !== root)) {
      const owner = declared(dir === root ? moduleOwner(root, file) ?? root : dir);
      for (const specifier of importsOf(ts, file, readFileSync(file, 'utf8'))) {
        const name = packageOf(specifier);
        if (name === null || owner.names.has(name)) continue;
        findings.push({ file: relative(root, file).split(sep).join('/'), specifier, owner: owner.name });
      }
    }
  }
  return findings;
}

/** The optional peers of the package in `dir`: each `peerDependencies` name that `peerDependenciesMeta` marks optional. */
function optionalPeers(dir) {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  return { name: pkg.name, peers: new Set(Object.keys(pkg.peerDependencies ?? {}).filter((n) => pkg.peerDependenciesMeta?.[n]?.optional === true)) };
}

/**
 * Every literal import of an optional peer in the shipped source (`src/`) of a workspace package,
 * as `{ file, specifier, owner }`: a static import, `import('<peer>')` or `typeof import('<peer>')`.
 * `tsc` of a consumer resolves each one, so it fails without the peer. A variable
 * specifier through `optionalPeer` is the allowed form.
 */
export function literalPeerImports(root, ts) {
  const dirs = packageDirs(root).filter((d) => d !== root && isDir(join(d, 'src')));
  const packages = new Set(dirs);
  const findings = [];
  for (const dir of dirs) {
    const { name, peers } = optionalPeers(dir);
    if (peers.size === 0) continue;
    for (const file of codeFiles(join(dir, 'src'), packages, true)) {
      for (const specifier of importsOf(ts, file, readFileSync(file, 'utf8'), true)) {
        if (peers.has(packageOf(specifier))) findings.push({ file: relative(root, file).split(sep).join('/'), specifier, owner: name });
      }
    }
  }
  return findings.sort((a, b) => a.file.localeCompare(b.file) || a.specifier.localeCompare(b.specifier));
}

/** The `@types` package of `name`: `@types/ssh2` for `ssh2`, `@types/scope__lib` for `@scope/lib`. */
function typesOf(name) {
  return `@types/${name.startsWith('@') ? name.slice(1).replace('/', '__') : name}`;
}

/**
 * Every import in the shipped source (`src/`) of a published workspace package of a `dependencies`
 * package whose `@types` package is a dev dependency only, as `{ file, specifier, owner, types }`.
 * A consumer `tsc` checks the shipped `.mts` sources, and without the types it fails with TS7016
 * (docs/site/architecture/providers.md). A peer brings its own types through the consumer.
 */
export function devTypeImports(root, ts) {
  const dirs = packageDirs(root).filter((d) => d !== root && isDir(join(d, 'src')));
  const packages = new Set(dirs);
  const findings = [];
  for (const dir of dirs) {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    if (pkg.private === true) continue;
    const runtime = pkg.dependencies ?? {};
    const dev = pkg.devDependencies ?? {};
    for (const file of codeFiles(join(dir, 'src'), packages, true)) {
      for (const specifier of importsOf(ts, file, readFileSync(file, 'utf8'), true)) {
        const name = packageOf(specifier);
        if (name === null || !(name in runtime)) continue;
        const types = typesOf(name);
        if (types in dev && !(types in runtime)) findings.push({ file: relative(root, file).split(sep).join('/'), specifier, owner: pkg.name, types });
      }
    }
  }
  return findings.sort((a, b) => a.file.localeCompare(b.file) || a.specifier.localeCompare(b.specifier));
}

/** The findings whose file the allow list lacks, and each allow entry that no finding names any more. */
export function peerGuard(findings, allow) {
  const listed = new Set(allow);
  const found = new Set(findings.map((f) => f.file));
  return { refused: findings.filter((f) => !listed.has(f.file)), stale: allow.filter((file) => !found.has(file)) };
}

/**
 * The files that keep a literal import of an optional peer. A `peer-imports.mjs` or `llm-peer.mjs`
 * file keeps it on purpose: the literal goes through the loader of the app, so the app gets one copy
 * of the peer. Any other file leaves this list when its import moves to a loader file.
 */
export const PEER_IMPORT_ALLOW = [
  'modules/abtests/ts/src/client/services/react.tsx',
  'modules/abtests/ts/src/client/services/solid.tsx',
  'modules/abtests/ts/src/console/http/abtests.mts',
  'modules/abtests/ts/src/console/index.mts',
  'modules/abtests/ts/src/console/services/abtests.page.tsx',
  'modules/abtests/ts/src/console/services/page-facts.mts',
  'modules/abtests/ts/src/console/services/pages.mts',
  'modules/abtests/ts/src/services/peer-imports.mjs',
  'modules/abuse/ts/src/services/peer-imports.mjs',
  'modules/approvals/ts/src/console/http/approvals.mts',
  'modules/approvals/ts/src/console/index.mts',
  'modules/audience/ts/src/console/services/acquisition-card.tsx',
  'modules/audience/ts/src/console/services/audience.page.tsx',
  'modules/audience/ts/src/console/services/brand-select.tsx',
  'modules/audience/ts/src/console/services/devices-card.tsx',
  'modules/audience/ts/src/console/services/geo-card.tsx',
  'modules/audience/ts/src/console/services/languages-card.tsx',
  'modules/audience/ts/src/console/services/parts.tsx',
  'modules/audience/ts/src/console/services/reach-card.tsx',
  'modules/audience/ts/src/console/services/scope.mts',
  'modules/audience/ts/src/console/services/seo-grid.tsx',
  'modules/audience/ts/src/console/services/seo-pages-card.tsx',
  'modules/audience/ts/src/console/services/seo-queries-card.tsx',
  'modules/audience/ts/src/services/peer-imports.mjs',
  'modules/audience/ts/src/services/seo-peer-imports.mjs',
  'modules/auth/ts/src/console/http/accounts.mts',
  'modules/auth/ts/src/console/http/impersonation.mts',
  'modules/auth/ts/src/console/http/sessions.mts',
  'modules/auth/ts/src/console/http/user-data.mts',
  'modules/auth/ts/src/console/http/users.mts',
  'modules/auth/ts/src/console/index.mts',
  'modules/auth/ts/src/services/peer-imports.mjs',
  'modules/auth/ts/src/ui/services/react/account.tsx',
  'modules/auth/ts/src/ui/services/react/magic-link.tsx',
  'modules/auth/ts/src/ui/services/react/parts.tsx',
  'modules/auth/ts/src/ui/services/react/recovery.tsx',
  'modules/auth/ts/src/ui/services/react/reset.tsx',
  'modules/auth/ts/src/ui/services/react/sessions.tsx',
  'modules/auth/ts/src/ui/services/react/sign-in.tsx',
  'modules/auth/ts/src/ui/services/react/totp.tsx',
  'modules/auth/ts/src/ui/services/solid/account.tsx',
  'modules/auth/ts/src/ui/services/solid/magic-link.tsx',
  'modules/auth/ts/src/ui/services/solid/parts.tsx',
  'modules/auth/ts/src/ui/services/solid/recovery.tsx',
  'modules/auth/ts/src/ui/services/solid/reset.tsx',
  'modules/auth/ts/src/ui/services/solid/sessions.tsx',
  'modules/auth/ts/src/ui/services/solid/sign-in.tsx',
  'modules/auth/ts/src/ui/services/solid/totp.tsx',
  'modules/broadcasts/ts/src/console/index.mts',
  'modules/broadcasts/ts/src/console/services/broadcast.page.tsx',
  'modules/broadcasts/ts/src/console/services/broadcasts.page.tsx',
  'modules/broadcasts/ts/src/console/services/campaign-states.mts',
  'modules/broadcasts/ts/src/console/services/composer-audience.tsx',
  'modules/broadcasts/ts/src/console/services/composer-message.tsx',
  'modules/broadcasts/ts/src/console/services/page-facts.mts',
  'modules/broadcasts/ts/src/console/services/pages.mts',
  'modules/broadcasts/ts/src/services/llm-peer.mjs',
  'modules/client/ts/src/provider.mts',
  'modules/client/ts/src/react/services/app.mts',
  'modules/client/ts/src/react/services/client.mts',
  'modules/client/ts/src/react/services/renderer.mts',
  'modules/client/ts/src/react/services/session-gate.mts',
  'modules/client/ts/src/react/services/start.mts',
  'modules/client/ts/src/solid/services/app.mts',
  'modules/client/ts/src/solid/services/client.mts',
  'modules/client/ts/src/solid/services/renderer.mts',
  'modules/client/ts/src/solid/services/session-gate.mts',
  'modules/client/ts/src/solid/services/start.mts',
  'modules/config/ts/src/public/http/public.mts',
  'modules/config/ts/src/public/routes.mts',
  'modules/console/ts/src/analytics/http/analytics.mts',
  'modules/console/ts/src/console/platform/entitlements.page.tsx',
  'modules/console/ts/src/console/platform/llm-calls.page.tsx',
  'modules/console/ts/src/console/platform/llm-prices.page.tsx',
  'modules/console/ts/src/console/platform/llm-prompts.page.tsx',
  'modules/console/ts/src/console/platform/online.page.tsx',
  'modules/console/ts/src/console/platform/orders.page.tsx',
  'modules/console/ts/src/console/platform/payments.page.tsx',
  'modules/console/ts/src/console/platform/settings.page.tsx',
  'modules/console/ts/src/console/platform/tenants.page.tsx',
  'modules/console/ts/src/console/platform/userbots-limits.tsx',
  'modules/console/ts/src/console/platform/userbots-sign-in.tsx',
  'modules/console/ts/src/console/platform/userbots.page.tsx',
  'modules/console/ts/src/console/shared/actor-cell.tsx',
  'modules/console/ts/src/console/shared/admins.page.tsx',
  'modules/console/ts/src/console/shared/api-keys.page.tsx',
  'modules/console/ts/src/console/shared/approval.page.tsx',
  'modules/console/ts/src/console/shared/approvals.page.tsx',
  'modules/console/ts/src/console/shared/audit.page.tsx',
  'modules/console/ts/src/console/shared/bots.page.tsx',
  'modules/console/ts/src/console/shared/dashboard.page.tsx',
  'modules/console/ts/src/console/shared/domains.page.tsx',
  'modules/console/ts/src/console/shared/list-totals.mts',
  'modules/console/ts/src/console/shared/new-users-bars.tsx',
  'modules/console/ts/src/console/shared/notifications.page.tsx',
  'modules/console/ts/src/console/shared/online-minutes.tsx',
  'modules/console/ts/src/console/shared/queue-effects.tsx',
  'modules/console/ts/src/console/shared/queue.page.tsx',
  'modules/console/ts/src/console/shared/realtime-overview.tsx',
  'modules/console/ts/src/console/shared/realtime.tsx',
  'modules/console/ts/src/console/shared/roles.page.tsx',
  'modules/console/ts/src/console/shared/sessions.page.tsx',
  'modules/console/ts/src/console/shared/user-figures.tsx',
  'modules/console/ts/src/console/shared/user-tabs.tsx',
  'modules/console/ts/src/console/shared/user.page.tsx',
  'modules/console/ts/src/console/shared/users.page.tsx',
  'modules/console/ts/src/console/shared/webhooks.page.tsx',
  'modules/console/ts/src/console/shared/widgets.tsx',
  'modules/console/ts/src/console/shared/zod-fields.tsx',
  'modules/console/ts/src/example/services/adapter.mts',
  'modules/console/ts/src/example/services/app-routes.mts',
  'modules/console/ts/src/react/services/app.tsx',
  'modules/console/ts/src/react/services/audience-cards.tsx',
  'modules/console/ts/src/react/services/bar-list.tsx',
  'modules/console/ts/src/react/services/board-drawer.tsx',
  'modules/console/ts/src/react/services/board-entity.tsx',
  'modules/console/ts/src/react/services/board-gestures.mts',
  'modules/console/ts/src/react/services/board-grid.tsx',
  'modules/console/ts/src/react/services/board-state.mts',
  'modules/console/ts/src/react/services/board-tiles.tsx',
  'modules/console/ts/src/react/services/board.tsx',
  'modules/console/ts/src/react/services/brand.tsx',
  'modules/console/ts/src/react/services/bulk-bar.tsx',
  'modules/console/ts/src/react/services/cells.tsx',
  'modules/console/ts/src/react/services/chart-cartesian.tsx',
  'modules/console/ts/src/react/services/chart-compare.tsx',
  'modules/console/ts/src/react/services/chart-format.mts',
  'modules/console/ts/src/react/services/chart-frame.tsx',
  'modules/console/ts/src/react/services/chart-range.tsx',
  'modules/console/ts/src/react/services/chart-share-figure.tsx',
  'modules/console/ts/src/react/services/chart-sparkline.tsx',
  'modules/console/ts/src/react/services/chart-stacked-bars.tsx',
  'modules/console/ts/src/react/services/chart-stat-strip.tsx',
  'modules/console/ts/src/react/services/chart-time-series.tsx',
  'modules/console/ts/src/react/services/chart-tooltip.tsx',
  'modules/console/ts/src/react/services/context.tsx',
  'modules/console/ts/src/react/services/counter-group.tsx',
  'modules/console/ts/src/react/services/data-grid.tsx',
  'modules/console/ts/src/react/services/data.mts',
  'modules/console/ts/src/react/services/date-field.tsx',
  'modules/console/ts/src/react/services/demo-entry.tsx',
  'modules/console/ts/src/react/services/demo-hook.mts',
  'modules/console/ts/src/react/services/demo.tsx',
  'modules/console/ts/src/react/services/endpoint-grid.tsx',
  'modules/console/ts/src/react/services/enter.tsx',
  'modules/console/ts/src/react/services/filter-chips.tsx',
  'modules/console/ts/src/react/services/form-dialog.tsx',
  'modules/console/ts/src/react/services/form-layout.tsx',
  'modules/console/ts/src/react/services/form.tsx',
  'modules/console/ts/src/react/services/funnel-chart.tsx',
  'modules/console/ts/src/react/services/grid-cells.tsx',
  'modules/console/ts/src/react/services/grid-column-drag.mts',
  'modules/console/ts/src/react/services/grid-column-menu.tsx',
  'modules/console/ts/src/react/services/grid-columns.tsx',
  'modules/console/ts/src/react/services/grid-data.mts',
  'modules/console/ts/src/react/services/grid-date-filter.tsx',
  'modules/console/ts/src/react/services/grid-filter-panels.tsx',
  'modules/console/ts/src/react/services/grid-filters.tsx',
  'modules/console/ts/src/react/services/grid-height.mts',
  'modules/console/ts/src/react/services/grid-pager.tsx',
  'modules/console/ts/src/react/services/grid-row-actions.tsx',
  'modules/console/ts/src/react/services/grid-selection.tsx',
  'modules/console/ts/src/react/services/grid-table.tsx',
  'modules/console/ts/src/react/services/grid-toolbar.tsx',
  'modules/console/ts/src/react/services/grid-types.mts',
  'modules/console/ts/src/react/services/header-items.tsx',
  'modules/console/ts/src/react/services/icons.tsx',
  'modules/console/ts/src/react/services/json-editor.tsx',
  'modules/console/ts/src/react/services/landing.tsx',
  'modules/console/ts/src/react/services/leave-guard.tsx',
  'modules/console/ts/src/react/services/load-failure.tsx',
  'modules/console/ts/src/react/services/loader-grace.mts',
  'modules/console/ts/src/react/services/loader-route.tsx',
  'modules/console/ts/src/react/services/page-actions.tsx',
  'modules/console/ts/src/react/services/page-header.tsx',
  'modules/console/ts/src/react/services/page-load.mts',
  'modules/console/ts/src/react/services/page-sections.tsx',
  'modules/console/ts/src/react/services/page.mts',
  'modules/console/ts/src/react/services/pending.tsx',
  'modules/console/ts/src/react/services/phone-preview.tsx',
  'modules/console/ts/src/react/services/preferences.mts',
  'modules/console/ts/src/react/services/redirects.tsx',
  'modules/console/ts/src/react/services/review.tsx',
  'modules/console/ts/src/react/services/route-table.mts',
  'modules/console/ts/src/react/services/router.tsx',
  'modules/console/ts/src/react/services/screen.tsx',
  'modules/console/ts/src/react/services/shell.tsx',
  'modules/console/ts/src/react/services/sidebar-entries.tsx',
  'modules/console/ts/src/react/services/sidebar.tsx',
  'modules/console/ts/src/react/services/sign-in.tsx',
  'modules/console/ts/src/react/services/sign-out.tsx',
  'modules/console/ts/src/react/services/stories/bulk-bar.stories.tsx',
  'modules/console/ts/src/react/services/stories/chart-frame.stories.tsx',
  'modules/console/ts/src/react/services/stories/compare.stories.tsx',
  'modules/console/ts/src/react/services/stories/console-page-header.stories.tsx',
  'modules/console/ts/src/react/services/stories/console-sign-in.stories.tsx',
  'modules/console/ts/src/react/services/stories/counter-group.stories.tsx',
  'modules/console/ts/src/react/services/stories/data-grid.stories.tsx',
  'modules/console/ts/src/react/services/stories/date-field.stories.tsx',
  'modules/console/ts/src/react/services/stories/endpoint-grid.stories.tsx',
  'modules/console/ts/src/react/services/stories/filter-chips.stories.tsx',
  'modules/console/ts/src/react/services/stories/form-layout.stories.tsx',
  'modules/console/ts/src/react/services/stories/form.stories.tsx',
  'modules/console/ts/src/react/services/stories/funnel-chart.stories.tsx',
  'modules/console/ts/src/react/services/stories/grid-cells.stories.tsx',
  'modules/console/ts/src/react/services/stories/header-items.stories.tsx',
  'modules/console/ts/src/react/services/stories/icon.stories.tsx',
  'modules/console/ts/src/react/services/stories/index.mts',
  'modules/console/ts/src/react/services/stories/json-editor.stories.tsx',
  'modules/console/ts/src/react/services/stories/json-review.stories.tsx',
  'modules/console/ts/src/react/services/stories/link.stories.tsx',
  'modules/console/ts/src/react/services/stories/load-failure.stories.tsx',
  'modules/console/ts/src/react/services/stories/page-samples.mts',
  'modules/console/ts/src/react/services/stories/phone-preview.stories.tsx',
  'modules/console/ts/src/react/services/stories/range-select.stories.tsx',
  'modules/console/ts/src/react/services/stories/shell-notices.stories.tsx',
  'modules/console/ts/src/react/services/stories/sidebar.stories.tsx',
  'modules/console/ts/src/react/services/stories/stacked-bars.stories.tsx',
  'modules/console/ts/src/react/services/stories/stat-strip.stories.tsx',
  'modules/console/ts/src/react/services/stories/story-console.tsx',
  'modules/console/ts/src/react/services/stories/time-series.stories.tsx',
  'modules/console/ts/src/react/services/stories/widget-board.stories.tsx',
  'modules/console/ts/src/react/services/stories/widget-frame.stories.tsx',
  'modules/console/ts/src/react/services/stories/world-map.stories.tsx',
  'modules/console/ts/src/react/services/theme-switch.tsx',
  'modules/console/ts/src/react/services/ui-elements.tsx',
  'modules/console/ts/src/react/services/user-tabs.tsx',
  'modules/console/ts/src/react/services/widget-frame.tsx',
  'modules/console/ts/src/react/services/widgets.tsx',
  'modules/console/ts/src/react/services/world-map-bubbles.tsx',
  'modules/console/ts/src/react/services/world-map-zoom.tsx',
  'modules/console/ts/src/react/services/world-map.tsx',
  'modules/console/ts/src/services/peer-imports.mjs',
  'modules/console/ts/src/vite/services/bundle-guard.mts',
  'modules/console/ts/src/vite/services/demo.mts',
  'modules/console/ts/src/vite/services/kind-build.mts',
  'modules/console/ts/src/vite/services/kinds.mts',
  'modules/console/ts/src/vite/services/loader.mts',
  'modules/console/ts/src/vite/services/page-discovery.mts',
  'modules/console/ts/src/vite/services/page-facts.mts',
  'modules/console/ts/src/vite/services/page-modules.mts',
  'modules/console/ts/src/vite/services/tenant.mts',
  'modules/gpu/ts/src/console/http/changes.mts',
  'modules/gpu/ts/src/console/http/state.mts',
  'modules/gpu/ts/src/console/index.mts',
  'modules/gpu/ts/src/console/services/gpu-panel.tsx',
  'modules/gpu/ts/src/console/services/gpu-parts.tsx',
  'modules/gpu/ts/src/console/services/gpu-review-text.mts',
  'modules/gpu/ts/src/console/services/gpu-review.tsx',
  'modules/gpu/ts/src/console/services/gpu-tables.tsx',
  'modules/gpu/ts/src/console/services/gpu-text.mts',
  'modules/gpu/ts/src/console/services/gpu.page.tsx',
  'modules/gpu/ts/src/console/services/page-facts.mts',
  'modules/gpu/ts/src/console/services/pages.mts',
  'modules/i18n/ts/src/commands/i18n.command.mts',
  'modules/kernel/ts/src/testing/contract.mts',
  'modules/kernel/ts/src/testing/redirect-trap.mts',
  'modules/kernel/ts/src/testing/tmp-dir.mts',
  'modules/llm/ts/src/console/http/calls.mts',
  'modules/llm/ts/src/console/http/prices.mts',
  'modules/llm/ts/src/console/http/prompts.mts',
  'modules/llm/ts/src/console/http/scope.mts',
  'modules/llm/ts/src/console/index.mts',
  'modules/llm/ts/src/store/commands/llm.command.mts',
  'modules/llm/ts/src/store/jobs/ledger-purge.job.mts',
  'modules/llm/ts/src/store/provider.mts',
  'modules/llm/ts/src/store/schema.mts',
  'modules/llm/ts/src/store/services/calls.mts',
  'modules/llm/ts/src/store/services/ledger.mts',
  'modules/llm/ts/src/store/services/prices.mts',
  'modules/llm/ts/src/store/services/prompt-store.mts',
  'modules/llm/ts/src/store/testing/index.mts',
  'modules/mail/ts/src/console/http/outbox.mts',
  'modules/mail/ts/src/console/index.mts',
  'modules/mail/ts/src/console/services/mail.page.tsx',
  'modules/mail/ts/src/console/services/page-facts.mts',
  'modules/mail/ts/src/console/services/pages.mts',
  'modules/mail/ts/src/services/peer-imports.mjs',
  'modules/modals/ts/src/console/http/modals.mts',
  'modules/modals/ts/src/console/index.mts',
  'modules/modals/ts/src/console/services/modals.page.tsx',
  'modules/modals/ts/src/console/services/page-facts.mts',
  'modules/modals/ts/src/console/services/pages.mts',
  'modules/modals/ts/src/console/services/user-modals.page.tsx',
  'modules/modals/ts/src/react/services/arbiter.mts',
  'modules/modals/ts/src/services/peer-imports.mjs',
  'modules/modals/ts/src/solid/services/arbiter.mts',
  'modules/notify/ts/src/console/http/notifications.mts',
  'modules/notify/ts/src/console/index.mts',
  'modules/notify/ts/src/services/peer-imports.mjs',
  'modules/notify/ts/src/ui/services/react/bind.mts',
  'modules/notify/ts/src/ui/services/react/notifications.tsx',
  'modules/notify/ts/src/ui/services/solid/bind.mts',
  'modules/notify/ts/src/ui/services/solid/notifications.tsx',
  'modules/ops/ts/src/status/services/telegram.mts',
  'modules/partners/ts/src/client/services/landing-view.tsx',
  'modules/partners/ts/src/client/services/react.mts',
  'modules/partners/ts/src/console/services/bot-sheet.tsx',
  'modules/partners/ts/src/console/services/bot-steps.tsx',
  'modules/partners/ts/src/console/services/bots-terms-card.tsx',
  'modules/partners/ts/src/console/services/bots.page.tsx',
  'modules/partners/ts/src/console/services/fact-kinds-card.tsx',
  'modules/partners/ts/src/console/services/integrations-tab.tsx',
  'modules/partners/ts/src/console/services/landing-access-card.tsx',
  'modules/partners/ts/src/console/services/landing-review.tsx',
  'modules/partners/ts/src/console/services/landings-card.tsx',
  'modules/partners/ts/src/console/services/new-partner.tsx',
  'modules/partners/ts/src/console/services/offers-terms-card.tsx',
  'modules/partners/ts/src/console/services/partner-state.tsx',
  'modules/partners/ts/src/console/services/partner.page.tsx',
  'modules/partners/ts/src/console/services/partners.page.tsx',
  'modules/partners/ts/src/console/services/payouts-card.tsx',
  'modules/partners/ts/src/console/services/request-reviews.tsx',
  'modules/partners/ts/src/console/services/requests.page.tsx',
  'modules/partners/ts/src/console/services/summary-widget.tsx',
  'modules/partners/ts/src/console/services/terms-tab.tsx',
  'modules/partners/ts/src/console/services/user-tab.tsx',
  'modules/partners/ts/src/console/services/wallet-card.tsx',
  'modules/partners/ts/src/partner/console/bot-art.tsx',
  'modules/partners/ts/src/partner/console/bot-checklist.tsx',
  'modules/partners/ts/src/partner/console/bot-parts.tsx',
  'modules/partners/ts/src/partner/console/bot-request-dialog.tsx',
  'modules/partners/ts/src/partner/console/broadcast-fields.tsx',
  'modules/partners/ts/src/partner/console/broadcast-logs.tsx',
  'modules/partners/ts/src/partner/console/broadcast-side.tsx',
  'modules/partners/ts/src/partner/console/builder-steps.tsx',
  'modules/partners/ts/src/partner/console/campaign-charts.tsx',
  'modules/partners/ts/src/partner/console/campaign-dialog.tsx',
  'modules/partners/ts/src/partner/console/campaign-parts.tsx',
  'modules/partners/ts/src/partner/console/campaign-tables.tsx',
  'modules/partners/ts/src/partner/console/campaign-widgets.tsx',
  'modules/partners/ts/src/partner/console/chat-preview.tsx',
  'modules/partners/ts/src/partner/console/delivery-drawer.tsx',
  'modules/partners/ts/src/partner/console/empty-panel.tsx',
  'modules/partners/ts/src/partner/console/event-drawer.tsx',
  'modules/partners/ts/src/partner/console/field-group.tsx',
  'modules/partners/ts/src/partner/console/figures.tsx',
  'modules/partners/ts/src/partner/console/grid-filters.tsx',
  'modules/partners/ts/src/partner/console/integration-wizard.tsx',
  'modules/partners/ts/src/partner/console/integrations-data.tsx',
  'modules/partners/ts/src/partner/console/landing-builder.tsx',
  'modules/partners/ts/src/partner/console/landing-data.tsx',
  'modules/partners/ts/src/partner/console/landing-link.tsx',
  'modules/partners/ts/src/partner/console/landing-sheet.tsx',
  'modules/partners/ts/src/partner/console/leaf-grid.tsx',
  'modules/partners/ts/src/partner/console/link-addresses.tsx',
  'modules/partners/ts/src/partner/console/link-dialog.tsx',
  'modules/partners/ts/src/partner/console/link-fields.tsx',
  'modules/partners/ts/src/partner/console/link-page.tsx',
  'modules/partners/ts/src/partner/console/markdown-view.tsx',
  'modules/partners/ts/src/partner/console/mcp-steps.tsx',
  'modules/partners/ts/src/partner/console/members-panel.tsx',
  'modules/partners/ts/src/partner/console/overview-board.tsx',
  'modules/partners/ts/src/partner/console/overview-catalogue.tsx',
  'modules/partners/ts/src/partner/console/overview-widgets.tsx',
  'modules/partners/ts/src/partner/console/panel-head.tsx',
  'modules/partners/ts/src/partner/console/partner-api.page.tsx',
  'modules/partners/ts/src/partner/console/partner-bot.page.tsx',
  'modules/partners/ts/src/partner/console/partner-bots.page.tsx',
  'modules/partners/ts/src/partner/console/partner-broadcasts.page.tsx',
  'modules/partners/ts/src/partner/console/partner-campaign.page.tsx',
  'modules/partners/ts/src/partner/console/partner-campaigns.page.tsx',
  'modules/partners/ts/src/partner/console/partner-consent.page.tsx',
  'modules/partners/ts/src/partner/console/partner-deliveries.page.tsx',
  'modules/partners/ts/src/partner/console/partner-docs.page.tsx',
  'modules/partners/ts/src/partner/console/partner-domains.page.tsx',
  'modules/partners/ts/src/partner/console/partner-events.page.tsx',
  'modules/partners/ts/src/partner/console/partner-goals.page.tsx',
  'modules/partners/ts/src/partner/console/partner-integrations.page.tsx',
  'modules/partners/ts/src/partner/console/partner-landings.page.tsx',
  'modules/partners/ts/src/partner/console/partner-links.page.tsx',
  'modules/partners/ts/src/partner/console/partner-members.page.tsx',
  'modules/partners/ts/src/partner/console/partner-overview.page.tsx',
  'modules/partners/ts/src/partner/console/partner-payments.page.tsx',
  'modules/partners/ts/src/partner/console/partner-realtime.page.tsx',
  'modules/partners/ts/src/partner/console/partner-sessions.page.tsx',
  'modules/partners/ts/src/partner/console/partner-settings.page.tsx',
  'modules/partners/ts/src/partner/console/partner-settlements.page.tsx',
  'modules/partners/ts/src/partner/console/partner-users.page.tsx',
  'modules/partners/ts/src/partner/console/pixel-step.tsx',
  'modules/partners/ts/src/partner/console/postback-step.tsx',
  'modules/partners/ts/src/partner/console/realtime-cards.tsx',
  'modules/partners/ts/src/partner/console/realtime-widgets.tsx',
  'modules/partners/ts/src/partner/console/scope.tsx',
  'modules/partners/ts/src/partner/console/secret-dialog.tsx',
  'modules/partners/ts/src/partner/console/settlements-parts.tsx',
  'modules/partners/ts/src/partner/console/spend-import-dialog.tsx',
  'modules/partners/ts/src/partner/console/spend-import-state.tsx',
  'modules/partners/ts/src/partner/console/spend-import-steps.tsx',
  'modules/partners/ts/src/partner/console/spend-import/peer-imports.mjs',
  'modules/partners/ts/src/partner/console/tags.tsx',
  'modules/partners/ts/src/partner/console/test-send.tsx',
  'modules/partners/ts/src/partner/console/user-drawer.tsx',
  'modules/partners/ts/src/partner/console/wizard-steps.tsx',
  'modules/partners/ts/src/telegram/services/add-wizard.mts',
  'modules/partners/ts/src/telegram/services/bots.mts',
  'modules/partners/ts/src/telegram/services/deps.mts',
  'modules/partners/ts/src/telegram/services/feature.mts',
  'modules/partners/ts/src/telegram/services/launch.mts',
  'modules/partners/ts/src/telegram/services/request-notices.mts',
  'modules/partners/ts/src/vite/services/spend-import-assets.mts',
  'modules/payments/ts/src/console/http/entitlements.mts',
  'modules/payments/ts/src/console/http/orders.mts',
  'modules/payments/ts/src/console/http/payments.mts',
  'modules/payments/ts/src/console/index.mts',
  'modules/qa/ts/src/routes.mts',
  'modules/ratelimit/ts/src/console/http/policies.mts',
  'modules/ratelimit/ts/src/console/index.mts',
  'modules/ratelimit/ts/src/console/services/page-facts.mts',
  'modules/ratelimit/ts/src/console/services/pages.mts',
  'modules/ratelimit/ts/src/console/services/ratelimit.page.tsx',
  'modules/referrals/ts/src/client/services/react.mts',
  'modules/referrals/ts/src/console/http/claims.mts',
  'modules/referrals/ts/src/console/http/network.mts',
  'modules/referrals/ts/src/console/http/rates.mts',
  'modules/referrals/ts/src/console/index.mts',
  'modules/referrals/ts/src/console/services/page-facts.mts',
  'modules/referrals/ts/src/console/services/pages.mts',
  'modules/referrals/ts/src/console/services/referrals-network.page.tsx',
  'modules/referrals/ts/src/console/services/referrals-rates.page.tsx',
  'modules/referrals/ts/src/console/services/referrals.page.tsx',
  'modules/storage/ts/src/http/http/objects.mts',
  'modules/storage/ts/src/http/routes.mts',
  'modules/telegram/ts/src/console/http/bots.mts',
  'modules/telegram/ts/src/console/index.mts',
  'modules/telegram/ts/src/console/services/refusals.mts',
  'modules/telegram/ts/src/stars/provider.mts',
  'modules/telegram/ts/src/stars/services/stars.mts',
  'modules/tenancy/ts/src/console/http/domains.mts',
  'modules/tenancy/ts/src/console/http/tenants.mts',
  'modules/tenancy/ts/src/console/index.mts',
  'modules/tenancy/ts/src/provider.mts',
  'modules/testing/ts/src/commands/test-lint.mts',
  'modules/testing/ts/src/eslint/index.mts',
  'modules/testing/ts/src/eslint/services/max-each-rows.mts',
  'modules/testing/ts/src/eslint/services/no-bare-fake-timers.mts',
  'modules/testing/ts/src/eslint/services/no-boolean-switch.mts',
  'modules/testing/ts/src/eslint/services/no-cleanup-in-body.mts',
  'modules/testing/ts/src/eslint/services/no-direct-time.mts',
  'modules/testing/ts/src/eslint/services/no-disabled-tests.mts',
  'modules/testing/ts/src/eslint/services/no-fixed-port.mts',
  'modules/testing/ts/src/eslint/services/no-global-fetch-stub.mts',
  'modules/testing/ts/src/eslint/services/no-math-random.mts',
  'modules/testing/ts/src/eslint/services/no-real-sleep.mts',
  'modules/testing/ts/src/eslint/services/no-restated-name.mts',
  'modules/testing/ts/src/eslint/services/no-retry.mts',
  'modules/testing/ts/src/eslint/services/no-skip.mts',
  'modules/testing/ts/src/eslint/services/no-timeout.mts',
  'modules/testing/ts/src/eslint/services/no-vi-mock.mts',
  'modules/testing/ts/src/eslint/services/title.mts',
  'modules/testing/ts/src/eslint/services/xfail-reason.mts',
  'modules/testing/ts/src/playwright/index.mts',
  'modules/testing/ts/src/playwright/services/fixtures.mts',
  'modules/testing/ts/src/playwright/services/global-setup.mts',
  'modules/testing/ts/src/playwright/services/servers.mts',
  'modules/testing/ts/src/services/gc.mts',
  'modules/testing/ts/src/vitest/services/setup-dom.mts',
  'modules/ui/ts/src/react/services/accordion.tsx',
  'modules/ui/ts/src/react/services/alert.tsx',
  'modules/ui/ts/src/react/services/app-loader.tsx',
  'modules/ui/ts/src/react/services/avatar.tsx',
  'modules/ui/ts/src/react/services/badge.tsx',
  'modules/ui/ts/src/react/services/bottom-nav.tsx',
  'modules/ui/ts/src/react/services/button.tsx',
  'modules/ui/ts/src/react/services/calendar.tsx',
  'modules/ui/ts/src/react/services/card.tsx',
  'modules/ui/ts/src/react/services/carousel.tsx',
  'modules/ui/ts/src/react/services/check-inputs.tsx',
  'modules/ui/ts/src/react/services/check-mark.tsx',
  'modules/ui/ts/src/react/services/chip.tsx',
  'modules/ui/ts/src/react/services/choice-item.mts',
  'modules/ui/ts/src/react/services/choice-tile.tsx',
  'modules/ui/ts/src/react/services/code-input.tsx',
  'modules/ui/ts/src/react/services/code-panel.tsx',
  'modules/ui/ts/src/react/services/collapsible.tsx',
  'modules/ui/ts/src/react/services/confirm-provider.tsx',
  'modules/ui/ts/src/react/services/confirm.tsx',
  'modules/ui/ts/src/react/services/content-swap.tsx',
  'modules/ui/ts/src/react/services/context.tsx',
  'modules/ui/ts/src/react/services/copy-button.tsx',
  'modules/ui/ts/src/react/services/count-up.tsx',
  'modules/ui/ts/src/react/services/count.tsx',
  'modules/ui/ts/src/react/services/countdown.tsx',
  'modules/ui/ts/src/react/services/date-input.tsx',
  'modules/ui/ts/src/react/services/date-range-filter.tsx',
  'modules/ui/ts/src/react/services/desktop-frame.tsx',
  'modules/ui/ts/src/react/services/detail-head.tsx',
  'modules/ui/ts/src/react/services/detail-list.tsx',
  'modules/ui/ts/src/react/services/device-toggle.tsx',
  'modules/ui/ts/src/react/services/dialog.tsx',
  'modules/ui/ts/src/react/services/divider.tsx',
  'modules/ui/ts/src/react/services/empty-state.tsx',
  'modules/ui/ts/src/react/services/facts.tsx',
  'modules/ui/ts/src/react/services/field.tsx',
  'modules/ui/ts/src/react/services/fit-text.tsx',
  'modules/ui/ts/src/react/services/form-section.tsx',
  'modules/ui/ts/src/react/services/guarded.tsx',
  'modules/ui/ts/src/react/services/back-button.tsx',
  'modules/ui/ts/src/react/services/full-screen.tsx',
  'modules/ui/ts/src/react/services/image.tsx',
  'modules/ui/ts/src/react/services/list-group.tsx',
  'modules/ui/ts/src/react/services/list-row.tsx',
  'modules/ui/ts/src/react/services/live-dot.tsx',
  'modules/ui/ts/src/react/services/live-pill.tsx',
  'modules/ui/ts/src/react/services/loading-pill.tsx',
  'modules/ui/ts/src/react/services/machine.mts',
  'modules/ui/ts/src/react/services/menu.tsx',
  'modules/ui/ts/src/react/services/min-width.mts',
  'modules/ui/ts/src/react/services/modal.tsx',
  'modules/ui/ts/src/react/services/multi-select.tsx',
  'modules/ui/ts/src/react/services/number-field.tsx',
  'modules/ui/ts/src/react/services/option-list.tsx',
  'modules/ui/ts/src/react/services/option-row.tsx',
  'modules/ui/ts/src/react/services/overlay-layer.tsx',
  'modules/ui/ts/src/react/services/page-header.tsx',
  'modules/ui/ts/src/react/services/page-indicator.tsx',
  'modules/ui/ts/src/react/services/phone-frame.tsx',
  'modules/ui/ts/src/react/services/pick-field.tsx',
  'modules/ui/ts/src/react/services/picker-field.tsx',
  'modules/ui/ts/src/react/services/placeholders.tsx',
  'modules/ui/ts/src/react/services/popover.tsx',
  'modules/ui/ts/src/react/services/progress-bar.tsx',
  'modules/ui/ts/src/react/services/qr.tsx',
  'modules/ui/ts/src/react/services/radio-group.tsx',
  'modules/ui/ts/src/react/services/reason.tsx',
  'modules/ui/ts/src/react/services/relative-time.tsx',
  'modules/ui/ts/src/react/services/scroll-row.tsx',
  'modules/ui/ts/src/react/services/scroll-to-top.tsx',
  'modules/ui/ts/src/react/services/searchable-select.tsx',
  'modules/ui/ts/src/react/services/section-head.tsx',
  'modules/ui/ts/src/react/services/select.tsx',
  'modules/ui/ts/src/react/services/separator.tsx',
  'modules/ui/ts/src/react/services/sheet.tsx',
  'modules/ui/ts/src/react/services/skeleton.tsx',
  'modules/ui/ts/src/react/services/slider.tsx',
  'modules/ui/ts/src/react/services/spinner.tsx',
  'modules/ui/ts/src/react/services/stat-card.tsx',
  'modules/ui/ts/src/react/services/status-badge.tsx',
  'modules/ui/ts/src/react/services/stepper.tsx',
  'modules/ui/ts/src/react/services/stories/accordion.stories.tsx',
  'modules/ui/ts/src/react/services/stories/action-button.tsx',
  'modules/ui/ts/src/react/services/stories/alert.stories.tsx',
  'modules/ui/ts/src/react/services/stories/app-loader.stories.tsx',
  'modules/ui/ts/src/react/services/stories/bottom-nav.stories.tsx',
  'modules/ui/ts/src/react/services/stories/button.stories.tsx',
  'modules/ui/ts/src/react/services/stories/calendar.stories.tsx',
  'modules/ui/ts/src/react/services/stories/card.stories.tsx',
  'modules/ui/ts/src/react/services/stories/carousel.stories.tsx',
  'modules/ui/ts/src/react/services/stories/check-inputs.stories.tsx',
  'modules/ui/ts/src/react/services/stories/chip.stories.tsx',
  'modules/ui/ts/src/react/services/stories/choice-tile.stories.tsx',
  'modules/ui/ts/src/react/services/stories/code-input.stories.tsx',
  'modules/ui/ts/src/react/services/stories/collapsible.stories.tsx',
  'modules/ui/ts/src/react/services/stories/confirm.stories.tsx',
  'modules/ui/ts/src/react/services/stories/content-swap.stories.tsx',
  'modules/ui/ts/src/react/services/stories/countdown.stories.tsx',
  'modules/ui/ts/src/react/services/stories/date-input.stories.tsx',
  'modules/ui/ts/src/react/services/stories/date-range-filter.stories.tsx',
  'modules/ui/ts/src/react/services/stories/device-toggle.stories.tsx',
  'modules/ui/ts/src/react/services/stories/dialog.stories.tsx',
  'modules/ui/ts/src/react/services/stories/empty-state.stories.tsx',
  'modules/ui/ts/src/react/services/stories/field.stories.tsx',
  'modules/ui/ts/src/react/services/stories/fit-text.stories.tsx',
  'modules/ui/ts/src/react/services/stories/form-section.stories.tsx',
  'modules/ui/ts/src/react/services/stories/guarded.stories.tsx',
  'modules/ui/ts/src/react/services/stories/full-screen.stories.tsx',
  'modules/ui/ts/src/react/services/stories/image.stories.tsx',
  'modules/ui/ts/src/react/services/stories/list-group.stories.tsx',
  'modules/ui/ts/src/react/services/stories/list-row.stories.tsx',
  'modules/ui/ts/src/react/services/stories/menu.stories.tsx',
  'modules/ui/ts/src/react/services/stories/multi-select.stories.tsx',
  'modules/ui/ts/src/react/services/stories/number-field.stories.tsx',
  'modules/ui/ts/src/react/services/stories/option-row.stories.tsx',
  'modules/ui/ts/src/react/services/stories/page-header.stories.tsx',
  'modules/ui/ts/src/react/services/stories/page-indicator.stories.tsx',
  'modules/ui/ts/src/react/services/stories/panel.mts',
  'modules/ui/ts/src/react/services/stories/picker-field.stories.tsx',
  'modules/ui/ts/src/react/services/stories/placeholders.stories.tsx',
  'modules/ui/ts/src/react/services/stories/popover.stories.tsx',
  'modules/ui/ts/src/react/services/stories/progress-bar.stories.tsx',
  'modules/ui/ts/src/react/services/stories/radio-group.stories.tsx',
  'modules/ui/ts/src/react/services/stories/reason.stories.tsx',
  'modules/ui/ts/src/react/services/stories/scroll-row.stories.tsx',
  'modules/ui/ts/src/react/services/stories/searchable-select.stories.tsx',
  'modules/ui/ts/src/react/services/stories/section-head.stories.tsx',
  'modules/ui/ts/src/react/services/stories/select.stories.tsx',
  'modules/ui/ts/src/react/services/stories/separator.stories.tsx',
  'modules/ui/ts/src/react/services/stories/sheet.stories.tsx',
  'modules/ui/ts/src/react/services/stories/slider.stories.tsx',
  'modules/ui/ts/src/react/services/stories/stat-card.stories.tsx',
  'modules/ui/ts/src/react/services/stories/tabs.stories.tsx',
  'modules/ui/ts/src/react/services/stories/tag-chip.stories.tsx',
  'modules/ui/ts/src/react/services/stories/text-input.stories.tsx',
  'modules/ui/ts/src/react/services/stories/toaster.stories.tsx',
  'modules/ui/ts/src/react/services/stories/toggle-group.stories.tsx',
  'modules/ui/ts/src/react/services/stories/tooltip.stories.tsx',
  'modules/ui/ts/src/react/services/stories/top-bar.stories.tsx',
  'modules/ui/ts/src/react/services/stories/wayfinding.stories.tsx',
  'modules/ui/ts/src/react/services/tab-strip.tsx',
  'modules/ui/ts/src/react/services/tabs.tsx',
  'modules/ui/ts/src/react/services/tag-chip.tsx',
  'modules/ui/ts/src/react/services/text-input.tsx',
  'modules/ui/ts/src/react/services/timeline.tsx',
  'modules/ui/ts/src/react/services/toaster.tsx',
  'modules/ui/ts/src/react/services/toggle-group.tsx',
  'modules/ui/ts/src/react/services/tooltip.tsx',
  'modules/ui/ts/src/react/services/top-bar.tsx',
  'modules/ui/ts/src/react/services/wayfinding.tsx',
  'modules/ui/ts/src/solid/services/accordion.tsx',
  'modules/ui/ts/src/solid/services/alert.tsx',
  'modules/ui/ts/src/solid/services/app-loader.tsx',
  'modules/ui/ts/src/solid/services/avatar.tsx',
  'modules/ui/ts/src/solid/services/badge.tsx',
  'modules/ui/ts/src/solid/services/bottom-nav.tsx',
  'modules/ui/ts/src/solid/services/button.tsx',
  'modules/ui/ts/src/solid/services/calendar.tsx',
  'modules/ui/ts/src/solid/services/card.tsx',
  'modules/ui/ts/src/solid/services/carousel.tsx',
  'modules/ui/ts/src/solid/services/check-inputs.tsx',
  'modules/ui/ts/src/solid/services/check-mark.tsx',
  'modules/ui/ts/src/solid/services/chip.tsx',
  'modules/ui/ts/src/solid/services/choice-item.mts',
  'modules/ui/ts/src/solid/services/choice-tile.tsx',
  'modules/ui/ts/src/solid/services/code-input.tsx',
  'modules/ui/ts/src/solid/services/code-panel.tsx',
  'modules/ui/ts/src/solid/services/collapsible.tsx',
  'modules/ui/ts/src/solid/services/confirm-provider.tsx',
  'modules/ui/ts/src/solid/services/confirm.tsx',
  'modules/ui/ts/src/solid/services/content-swap.tsx',
  'modules/ui/ts/src/solid/services/context.tsx',
  'modules/ui/ts/src/solid/services/copy-button.tsx',
  'modules/ui/ts/src/solid/services/count-up.tsx',
  'modules/ui/ts/src/solid/services/count.tsx',
  'modules/ui/ts/src/solid/services/countdown.tsx',
  'modules/ui/ts/src/solid/services/date-input.tsx',
  'modules/ui/ts/src/solid/services/date-range-filter.tsx',
  'modules/ui/ts/src/solid/services/desktop-frame.tsx',
  'modules/ui/ts/src/solid/services/detail-head.tsx',
  'modules/ui/ts/src/solid/services/detail-list.tsx',
  'modules/ui/ts/src/solid/services/device-toggle.tsx',
  'modules/ui/ts/src/solid/services/dialog.tsx',
  'modules/ui/ts/src/solid/services/divider.tsx',
  'modules/ui/ts/src/solid/services/empty-state.tsx',
  'modules/ui/ts/src/solid/services/facts.tsx',
  'modules/ui/ts/src/solid/services/field.tsx',
  'modules/ui/ts/src/solid/services/fit-text.tsx',
  'modules/ui/ts/src/solid/services/form-section.tsx',
  'modules/ui/ts/src/solid/services/guarded.tsx',
  'modules/ui/ts/src/solid/services/back-button.tsx',
  'modules/ui/ts/src/solid/services/full-screen.tsx',
  'modules/ui/ts/src/solid/services/image.tsx',
  'modules/ui/ts/src/solid/services/list-group.tsx',
  'modules/ui/ts/src/solid/services/list-row.tsx',
  'modules/ui/ts/src/solid/services/live-dot.tsx',
  'modules/ui/ts/src/solid/services/live-pill.tsx',
  'modules/ui/ts/src/solid/services/loading-pill.tsx',
  'modules/ui/ts/src/solid/services/machine.mts',
  'modules/ui/ts/src/solid/services/menu.tsx',
  'modules/ui/ts/src/solid/services/min-width.mts',
  'modules/ui/ts/src/solid/services/modal.tsx',
  'modules/ui/ts/src/solid/services/multi-select.tsx',
  'modules/ui/ts/src/solid/services/number-field.tsx',
  'modules/ui/ts/src/solid/services/option-list.tsx',
  'modules/ui/ts/src/solid/services/option-row.tsx',
  'modules/ui/ts/src/solid/services/overlay-layer.tsx',
  'modules/ui/ts/src/solid/services/page-header.tsx',
  'modules/ui/ts/src/solid/services/page-indicator.tsx',
  'modules/ui/ts/src/solid/services/phone-frame.tsx',
  'modules/ui/ts/src/solid/services/pick-field.tsx',
  'modules/ui/ts/src/solid/services/picker-field.tsx',
  'modules/ui/ts/src/solid/services/placeholders.tsx',
  'modules/ui/ts/src/solid/services/popover.tsx',
  'modules/ui/ts/src/solid/services/progress-bar.tsx',
  'modules/ui/ts/src/solid/services/qr.tsx',
  'modules/ui/ts/src/solid/services/radio-group.tsx',
  'modules/ui/ts/src/solid/services/reason.tsx',
  'modules/ui/ts/src/solid/services/relative-time.tsx',
  'modules/ui/ts/src/solid/services/scroll-row.tsx',
  'modules/ui/ts/src/solid/services/scroll-to-top.tsx',
  'modules/ui/ts/src/solid/services/searchable-select.tsx',
  'modules/ui/ts/src/solid/services/section-head.tsx',
  'modules/ui/ts/src/solid/services/select.tsx',
  'modules/ui/ts/src/solid/services/separator.tsx',
  'modules/ui/ts/src/solid/services/sheet.tsx',
  'modules/ui/ts/src/solid/services/skeleton.tsx',
  'modules/ui/ts/src/solid/services/slider.tsx',
  'modules/ui/ts/src/solid/services/spinner.tsx',
  'modules/ui/ts/src/solid/services/stat-card.tsx',
  'modules/ui/ts/src/solid/services/status-badge.tsx',
  'modules/ui/ts/src/solid/services/stepper.tsx',
  'modules/ui/ts/src/solid/services/stories/accordion.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/action-button.tsx',
  'modules/ui/ts/src/solid/services/stories/alert.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/app-loader.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/bottom-nav.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/button.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/calendar.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/card.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/carousel.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/check-inputs.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/chip.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/choice-tile.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/code-input.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/collapsible.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/confirm.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/content-swap.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/countdown.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/date-input.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/date-range-filter.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/device-toggle.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/dialog.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/empty-state.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/field.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/fit-text.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/form-section.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/guarded.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/full-screen.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/image.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/list-group.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/list-row.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/menu.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/multi-select.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/number-field.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/option-row.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/page-header.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/page-indicator.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/panel.mts',
  'modules/ui/ts/src/solid/services/stories/picker-field.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/placeholders.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/popover.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/progress-bar.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/radio-group.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/reason.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/scroll-row.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/searchable-select.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/section-head.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/select.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/separator.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/sheet.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/slider.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/stat-card.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/tabs.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/tag-chip.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/text-input.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/toaster.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/toggle-group.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/tooltip.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/top-bar.stories.tsx',
  'modules/ui/ts/src/solid/services/stories/wayfinding.stories.tsx',
  'modules/ui/ts/src/solid/services/tab-strip.tsx',
  'modules/ui/ts/src/solid/services/tabs.tsx',
  'modules/ui/ts/src/solid/services/tag-chip.tsx',
  'modules/ui/ts/src/solid/services/text-input.tsx',
  'modules/ui/ts/src/solid/services/timeline.tsx',
  'modules/ui/ts/src/solid/services/toaster.tsx',
  'modules/ui/ts/src/solid/services/toggle-group.tsx',
  'modules/ui/ts/src/solid/services/tooltip.tsx',
  'modules/ui/ts/src/solid/services/top-bar.tsx',
  'modules/ui/ts/src/solid/services/wayfinding.tsx',
  'modules/userbots/ts/src/console/http/accounts.mts',
  'modules/userbots/ts/src/console/http/sign-in.mts',
  'modules/userbots/ts/src/console/index.mts',
  'modules/userbots/ts/src/console/services/gate.mts',
  'modules/userbots/ts/src/console/services/refusals.mts',
  'modules/webhooks/ts/src/console/http/deliveries.mts',
  'modules/webhooks/ts/src/console/http/endpoints.mts',
  'modules/webhooks/ts/src/console/index.mts',
];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const ts = createRequire(import.meta.url)('typescript');
  const findings = undeclaredImports(root, ts);
  for (const f of findings) console.error(`${f.file}: imports ${f.specifier}, which ${f.owner} does not list in its package.json`);
  const { refused, stale } = peerGuard(literalPeerImports(root, ts), PEER_IMPORT_ALLOW);
  for (const f of refused) console.error(`${f.file}: imports the optional peer ${f.specifier} of ${f.owner} with a literal specifier. Load it through optionalPeer with a local interface (docs/site/architecture/providers.md).`);
  for (const file of stale) console.error(`${file}: is in PEER_IMPORT_ALLOW of tools/repo/check-imports.mjs and has no literal peer import. Remove the entry.`);
  const devTypes = devTypeImports(root, ts);
  for (const f of devTypes) console.error(`${f.file}: imports ${f.specifier}, and ${f.owner} lists ${f.types} only in devDependencies. Move it to dependencies, or a consumer type check fails with TS7016.`);
  if (findings.length > 0) console.error(`check-imports: ${findings.length} imports of packages that the importing package does not declare. Add each to that package.json.`);
  if (refused.length > 0 || stale.length > 0) console.error(`check-imports: ${refused.length} literal optional peer imports outside the allow list, ${stale.length} stale allow entries.`);
  if (devTypes.length > 0) console.error(`check-imports: ${devTypes.length} shipped imports whose @types package is a dev dependency only.`);
  if (findings.length > 0 || refused.length > 0 || stale.length > 0 || devTypes.length > 0) process.exit(1);
  console.log(`check-imports: every import of ${packageDirs(root).length} packages is declared, no new literal optional peer import, and no shipped import with dev-only types`);
}
