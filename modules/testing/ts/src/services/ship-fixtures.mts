// The package entries that ship `fixtures/contract/` of a module: `launchwright.fixtures` of
// `ts/package.json` (read by `tools/release/pack.mjs`) and a hatch `force-include` of
// `py/pyproject.toml` for the wheel. A contract suite reads its cases through `moduleFixture`.
import { LaunchwrightError } from '@launchwrighthq/kernel';

const FORCE_INCLUDE = '[tool.hatch.build.targets.wheel.force-include]';
const WHEEL = '[tool.hatch.build.targets.wheel]';

/** `ts/package.json` with `contract` in `launchwright.fixtures`, or null when it lists it. */
export function shipNpmFixtures(current: string, path: string): string | null {
  let pkg: { launchwright?: { fixtures?: unknown } };
  try {
    pkg = JSON.parse(current) as typeof pkg;
  } catch (cause) {
    throw new LaunchwrightError('testing.make', `${path} is not valid JSON`, { cause, context: { path } });
  }
  const fixtures = pkg.launchwright?.fixtures;
  const list: unknown[] = Array.isArray(fixtures) ? fixtures : [];
  if (list.includes('contract')) return null;
  const scripts = current.search(/^ {2}"scripts":/m);
  if (pkg.launchwright === undefined && scripts >= 0) {
    return `${current.slice(0, scripts)}  "launchwright": {\n    "fixtures": ["contract"]\n  },\n${current.slice(scripts)}`;
  }
  pkg.launchwright = { ...pkg.launchwright, fixtures: [...list, 'contract'] };
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

/** The index after the last entry line of the TOML table that starts at `start`. */
function tableEnd(lines: string[], start: number): number {
  let end = start + 1;
  while (end < lines.length && (lines[end] as string).trim() !== '' && !(lines[end] as string).startsWith('[')) end += 1;
  return end;
}

/** `py/pyproject.toml` with the force-include of `fixtures/contract`, or null when it has one. */
export function shipWheelFixtures(current: string, pkg: string): string | null {
  const lines = current.split('\n');
  if (lines.some((l) => l.startsWith('"../fixtures/contract" ='))) return null;
  const entry = `"../fixtures/contract" = "launchwright/${pkg}/fixtures/contract"`;
  const table = lines.indexOf(FORCE_INCLUDE);
  if (table >= 0) {
    lines.splice(tableEnd(lines, table), 0, entry);
    return lines.join('\n');
  }
  const wheel = lines.indexOf(WHEEL);
  if (wheel >= 0) {
    lines.splice(tableEnd(lines, wheel), 0, '', FORCE_INCLUDE, entry);
    return lines.join('\n');
  }
  return `${current.trimEnd()}\n\n${FORCE_INCLUDE}\n${entry}\n`;
}
