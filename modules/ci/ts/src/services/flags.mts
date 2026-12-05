// The argument parser of the ci commands, on the kernel `parseCommandArgs`.
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';

export interface Parsed {
  flags: Record<string, string | true>;
  /** The arguments that are not flags, in order. */
  rest: string[];
}

/**
 * Reads `--name value` and `--name=value` for each name in `valued`, and `--name` for each name in
 * `bare`. Returns a problem in words for anything else.
 */
export function parseFlags(args: string[], valued: string[], bare: string[]): Parsed | string {
  let parsed;
  try {
    parsed = parseCommandArgs({ values: valued, switches: bare }, args);
  } catch (err) {
    if (err instanceof UsageError) return err.message;
    throw err;
  }
  const flags: Record<string, string | true> = {};
  for (const [name, value] of Object.entries(parsed.values)) {
    if (value === undefined || value === '') return `--${name} needs a value`;
    flags[name] = value;
  }
  for (const name of parsed.switches) flags[name] = true;
  return { flags, rest: parsed.positionals };
}
