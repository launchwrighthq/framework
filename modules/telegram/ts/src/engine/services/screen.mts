// The UI router DSL: screens are routes with path params, like a web router. A route holds a
// loader, a view and a guard. The view returns text and a button grid. `link` and `act` build a
// button that moves to a route; `buttons` builds a grid from a label list. The navigator in
// `navigator.mts` runs these and keeps the back stack.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { AccessRule } from './access.mts';
import type { TgContext } from './context.mts';
import type { ButtonSpec } from './keyboard.mts';

/** The callback routes that the navigator owns. Each is a valid `<namespace>:<action>`. */
export const NAV_GO = 'nav:go';
export const NAV_BACK = 'nav:back';
export const NAV_HOME = 'nav:home';

const PATH = /^(?:\*|[a-z0-9_]+(?:\/(?::?[a-z0-9_]+|\*))*)$/;
const PARAM = /^:([a-z][a-z0-9_]*)$/;

/** The navigation handle a route uses to move the user. The navigator passes it to every handler. */
export interface Nav {
  /** Pushes a path and renders it. */
  go(path: string): Promise<void>;
  /** Swaps the current path for another without growing the stack. */
  replace(path: string): Promise<void>;
  /** Pops the stack and renders the screen below. */
  back(): Promise<void>;
  /** Resets the stack to the home path and renders it. */
  home(): Promise<void>;
}

/** The values a route handler reads: the path params, the loaded data, and the navigation handle. */
export interface ScreenArgs<D = unknown> {
  params: Record<string, string>;
  data: D;
  nav: Nav;
}

/** One screen: a message text and a button grid. Back and Home are added by the navigator. */
export interface ScreenView {
  text: string;
  /** The button grid. Each button is a `link`, an `act`, a url or a Mini App button. */
  rows?: readonly (readonly ButtonSpec[])[];
  /** Sends a new message instead of editing the current one. Default false. */
  fresh?: boolean;
  /** Hides the Back button that the navigator adds by default. */
  back?: false;
  /** Hides the Home button that the navigator adds by default. */
  home?: false;
}

/** A redirect to another path, returned from `load`. The navigator renders the target instead. */
export interface Redirect {
  redirect: string;
}

export function redirect(path: string): Redirect {
  return { redirect: path };
}

export function isRedirect(value: unknown): value is Redirect {
  return typeof value === 'object' && value !== null && typeof (value as Redirect).redirect === 'string';
}

export type LoadArgs = { params: Record<string, string>; nav: Nav };
export type TextArgs = { params: Record<string, string>; text: string; nav: Nav };

/** A route definition. `path` holds static segments and `:param` segments, for example `bots/:id`. */
// A route table holds routes of different data types, so the stored type is `any`, as the wizard
// stores `WizardDef<S = any>`. `route()` keeps the data type for one route's own `load` and `view`.
export interface RouteDef<D = any> {
  path: string;
  /** The guard. The navigator checks it before `load` and `view`. */
  access?: AccessRule;
  /** Runs before `view`. Returns the view data, or a `redirect` to another path. */
  load?: (ctx: TgContext, args: LoadArgs) => Promise<D | Redirect> | D | Redirect;
  /** Returns the screen. */
  view: (ctx: TgContext, args: ScreenArgs<D>) => ScreenView | Promise<ScreenView>;
  /** When true, the next text message of the user goes to `onText` while this screen is current. */
  prompt?: boolean;
  onText?: (ctx: TgContext, args: TextArgs) => Promise<void> | void;
}

function fail(message: string, context: Record<string, unknown> = {}): never {
  throw new LaunchwrightError('telegram.route.invalid', message, { context });
}

/** Checks a path and returns the route. A path is `*`, or segments of a-z, 0-9, _ and `:param`. */
export function route<D>(path: string, def: Omit<RouteDef<D>, 'path'>): RouteDef<D> {
  if (!PATH.test(path)) fail(`Route path "${path}" must be "*" or segments of a-z, 0-9, _ and :param.`, { path });
  return { path, ...def };
}

/** A concrete path for a link. The navigator refuses a pattern (a `:param` segment) at build time. */
export function checkConcrete(path: string): void {
  for (const segment of path.split('/')) {
    if (segment.startsWith(':') || segment === '*') fail(`Link path "${path}" is a pattern, not a concrete path.`, { path });
  }
}

/** A button that moves to `path`. The navigator renders that route in place. */
export function link(label: string, path: string): ButtonSpec {
  checkConcrete(path);
  return { text: label, action: NAV_GO, args: [path] };
}

/**
 * A button that runs an action in place. An act links to a route whose `load` does the work and
 * whose `view` shows the result, so the action and its screen stay in one place.
 */
export const act = link;

/** Turns a label into a path segment: lower case, and runs of other characters become one `_`. */
export function slug(label: string): string {
  const s = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return s.length > 0 ? s : 'item';
}

/**
 * Builds a one-per-row button grid from a list. A string becomes a link to its slug, so
 * `buttons(['Rotate', 'Disable'])` links to the routes `rotate` and `disable`. A `ButtonSpec`
 * passes through, so `link(...)` and `act(...)` work in the list.
 */
export function buttons(list: readonly (string | ButtonSpec)[]): { rows: ButtonSpec[][] } {
  const rows = list.map((item) => [typeof item === 'string' ? link(item, slug(item)) : item]);
  return { rows };
}

/** The result of a match: the route and the params it captured. */
export interface Match {
  route: RouteDef;
  params: Record<string, string>;
}

/** Matches a concrete path to a real route of the table. Ignores the `*` fallback. */
export function findRoute(table: readonly RouteDef[], path: string): Match | undefined {
  const parts = path.split('/');
  for (const route of table) {
    if (route.path === '*') continue;
    const pattern = route.path.split('/');
    if (pattern.length !== parts.length) continue;
    const params: Record<string, string> = {};
    let ok = true;
    for (let i = 0; i < pattern.length; i += 1) {
      const seg = pattern[i] as string;
      const value = parts[i] as string;
      const param = PARAM.exec(seg);
      if (param) params[param[1] as string] = value;
      else if (seg !== value) {
        ok = false;
        break;
      }
    }
    if (ok) return { route, params };
  }
  return undefined;
}

/** Matches a concrete path to a route. A `*` route is the fallback when no real route matches. */
export function matchRoute(table: readonly RouteDef[], path: string): Match | undefined {
  const found = findRoute(table, path);
  if (found) return found;
  const fallback = table.find((r) => r.path === '*');
  return fallback ? { route: fallback, params: { path } } : undefined;
}
