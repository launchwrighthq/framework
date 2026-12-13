// Config key `check.ignore` of `lw check`: folders and files from the project root that the check
// leaves out, such as a third-party app with a layout of its own. It reads the key as text.
import type { ProjectFinding } from '../commands/check.mts';
import { moduleKeyLiteral } from '../config-literal.mts';
import { PROJECT_MARKER } from '../project.mts';

function isProjectPath(value: unknown): value is string {
  if (typeof value !== 'string' || value === '' || value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false;
  return !value.split(/[\\/]/).includes('..');
}

/** The paths of `check.ignore` in the config text. A value that is no list of project paths gives no path and a finding. */
export function checkIgnore(configText: string): { ignore: string[]; findings: ProjectFinding[] } {
  const value = moduleKeyLiteral(configText, 'check', 'ignore');
  if (value === undefined) return { ignore: [], findings: [] };
  if (Array.isArray(value) && value.every(isProjectPath)) return { ignore: value, findings: [] };
  const message = 'check.ignore lists folders and files relative to the project root, such as apps/client; no absolute path and no ..';
  return { ignore: [], findings: [{ file: PROJECT_MARKER, rule: 'check.ignore', message }] };
}
