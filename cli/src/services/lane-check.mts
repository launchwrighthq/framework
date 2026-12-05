// The lane rule of `lw check`: two patterns of equal length in two
// lanes of `queue.lanes` that match one kind. It reads only that key as text and runs no project code.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { laneClashes } from '@launchwrighthq/queue/lanes';
import type { ProjectFinding } from '../commands/check.mts';
import { moduleKeyLiteral } from '../config-literal.mts';
import { isFile } from '../files.mts';
import { PROJECT_MARKER } from '../project.mts';

function isLaneMap(value: unknown): value is Record<string, string[]> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  return Object.values(value).every((p) => Array.isArray(p) && p.every((s) => typeof s === 'string'));
}

/** The findings of `queue.lanes` in the config of `root`. None when the config has no lanes. */
export async function checkQueueLanes(root: string): Promise<ProjectFinding[]> {
  const file = join(root, PROJECT_MARKER);
  if (!(await isFile(file))) return [];
  const lanes = moduleKeyLiteral(await readFile(file, 'utf8'), 'queue', 'lanes');
  if (lanes === undefined) return [];
  if (!isLaneMap(lanes)) return [{ file: PROJECT_MARKER, rule: 'queue.lanes', message: 'queue.lanes maps each lane name to a list of kind patterns' }];
  return laneClashes(lanes).map((c) => ({ file: PROJECT_MARKER, rule: 'queue.lanes', message: c.message }));
}
