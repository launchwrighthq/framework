// The aliases of a theme: the names of a product for the kit variables. A product that keeps its own
// CSS maps its names once, and its rules follow the theme in light and dark.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';

/** A product variable to a kit variable, such as `{ '--bg': '--lw-color-surface' }`. */
export type ThemeAliases = Readonly<Record<string, string>>;

const NAME = /^--[a-zA-Z][\w-]*$/;

function refuse(message: string, alias: string): never {
  throw new LaunchwrightError('ui.theme.invalid', message, { context: { alias } });
}

/**
 * The rule that declares `aliases`, or an empty text with none. `css` is the theme CSS so far. An
 * alias of a variable that it does not declare throws `ui.theme.invalid`. The rule also applies on
 * each `data-theme` element, because a `var()` resolves where it is declared.
 */
export function aliasBlock(aliases: ThemeAliases, css: string): string {
  const entries = Object.entries(aliases);
  if (entries.length === 0) return '';
  const known = new Set<string>(css.match(/--lw-[a-z0-9-]+(?=:)/g) ?? []);
  const lines = entries.map(([name, target]) => {
    if (!NAME.test(name) || name.startsWith('--lw-')) refuse(`alias ${JSON.stringify(name)} must be a CSS variable outside --lw-, such as --bg`, name);
    if (!known.has(target)) refuse(`alias ${name} names ${JSON.stringify(target)}, which is no variable of the theme`, name);
    return `  ${name}: var(${target});\n`;
  });
  return `\n:root,\n[data-theme] {\n${lines.join('')}}\n`;
}
