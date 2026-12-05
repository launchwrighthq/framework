// `lw make:fixture http <driver> <case>`: an empty recorded HTTP file in
// `fixtures/http/<driver>/` of the module that has the driver, or of the project.
import { existsSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { Clock } from '@launchwrighthq/kernel';
import { type GeneratedFile, makeError } from './generated.mts';
import type { HttpRecording } from './http-record.mts';

const NAME = /^[a-z0-9][a-z0-9-]*$/;

function folders(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : [];
}

/** The modules with a driver file `drivers/<kind>/<driver>.mts` or `.py`. */
function modulesWithDriver(root: string, driver: string): string[] {
  const out: string[] = [];
  for (const m of folders(join(root, 'modules'))) {
    const tsKinds = folders(join(root, 'modules', m, 'ts', 'src', 'drivers'));
    const pyRoot = join(root, 'modules', m, 'py', 'src', 'launchwright');
    const pyKinds = folders(pyRoot).flatMap((pkg) => folders(join(pyRoot, pkg, 'drivers')).map((k) => join(pyRoot, pkg, 'drivers', k)));
    const hit =
      tsKinds.some((k) => existsSync(join(root, 'modules', m, 'ts', 'src', 'drivers', k, `${driver}.mts`))) ||
      pyKinds.some((k) => existsSync(join(k, `${driver.replaceAll('-', '_')}.py`)));
    if (hit) out.push(m);
  }
  return out;
}

/**
 * The recorded file of `driver` and `name` (the case). In the framework repo it goes to the module
 * that `here` lies in, else to the one module with the driver. In a project it goes to `fixtures/http/`.
 */
export function httpFixtureFile(root: string, here: string, driver: string, name: string, clock: Clock): GeneratedFile {
  for (const [what, value] of [['driver', driver], ['case', name]] as const) {
    if (!NAME.test(value)) throw makeError(`the ${what} name ${value} must be lower case letters, digits and - (spec 2.6)`, { [what]: value });
  }
  let base = '';
  if (existsSync(join(root, 'modules', 'kernel', 'module.toml'))) {
    const inside = relative(root, here).split(sep);
    const own = inside[0] === 'modules' && inside[1] && existsSync(join(root, 'modules', inside[1], 'module.toml')) ? inside[1] : null;
    const found = own === null ? modulesWithDriver(root, driver) : [own];
    if (found.length === 0) throw makeError(`no module has a driver ${driver}; run it inside the module folder, or name a driver of drivers/<kind>/<driver>.mts`, { driver });
    if (found.length > 1) throw makeError(`the modules ${found.join(', ')} have a driver ${driver}; run it inside the module folder`, { driver });
    base = `modules/${found[0]}/`;
  }
  const recording: HttpRecording = { format: 1, driver, recorded: clock.date().toISOString().slice(0, 10), exchanges: [] };
  return { path: `${base}fixtures/http/${driver}/${name}.json`, text: `${JSON.stringify(recording, null, 2)}\n` };
}
