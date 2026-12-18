// The primary actions of an example: `actions.json` beside its fixture folder. The recorder sends
// each one once after the route visits and keeps its answer as a write fixture under the action
// path, where `:id` stands for the row, so a demo build answers the action on any row. The `reads`
// of the file are GET calls that no route visit makes, such as the row that a sheet opens on a
// click. The recorder sends each one before the actions and keeps its answer under its own path.
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { ExampleEntry } from './entries.mts';
import type { ApiCapture } from './fixtures.mts';

/** The segment of an action path that the recorder fills with the id of a seeded row. */
export const ROW_SEGMENT = ':id';

const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);

/** One primary action of an example page. */
export const exampleAction = z
  .object({
    /** The app route of the page that shows the action. */
    page: z.string().regex(/^\/\S*$/, 'a path that starts with /'),
    /** The button text, for the error messages and the docs. */
    label: z.string().min(1),
    method: z.enum(['POST', 'PUT', 'PATCH', 'DELETE']),
    /** The API path. `:id` takes `id`, or the `key` field of the first row of `row.list` that matches `row.where`. */
    path: z.string().regex(/^\/\S*$/, 'a path that starts with /'),
    id: z.string().min(1).optional(),
    row: z
      .object({
        list: z.string().regex(/^\/\S*$/, 'a path that starts with /'),
        where: z.record(z.string(), scalar).default({}),
        key: z.string().min(1).default('id'),
      })
      .strict()
      .optional(),
    body: z.unknown().optional(),
  })
  .strict();
export type ExampleAction = z.infer<typeof exampleAction>;

/** One GET call of an example page that no route visit makes. `label` names what the page shows. */
export const exampleRead = exampleAction.omit({ method: true, body: true });
export type ExampleRead = z.infer<typeof exampleRead>;

const actionsFile = z.object({ actions: z.array(exampleAction), reads: z.array(exampleRead).default([]) }).strict();
type ActionsFile = z.infer<typeof actionsFile>;

/** The file of the actions of an example: `actions.json` beside its fixture folder. */
export function actionsPath(root: string, entry: ExampleEntry): string {
  return join(dirname(resolve(root, entry.fixtures)), 'actions.json');
}

/** The calls of `file`, or none when it does not exist. Throws `build.example.actions` for a bad file. */
async function readActionsFile(file: string): Promise<ActionsFile> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return { actions: [], reads: [] };
    throw new LaunchwrightError('build.example.actions', `Cannot read ${file}.`, { cause, context: { file } });
  }
  let json: unknown;
  try {
    json = JSON.parse(text) as unknown;
  } catch (cause) {
    throw new LaunchwrightError('build.example.actions', `${file} is not JSON.`, { cause, context: { file } });
  }
  const parsed = actionsFile.safeParse(json);
  if (!parsed.success) throw new LaunchwrightError('build.example.actions', `${file} is not an actions file: ${parsed.error.message}`, { cause: parsed.error, context: { file } });
  for (const call of [...parsed.data.actions, ...parsed.data.reads]) {
    const needsRow = call.path.split('/').includes(ROW_SEGMENT);
    if (needsRow && call.id === undefined && call.row === undefined) {
      throw new LaunchwrightError('build.example.actions', `Action "${call.label}" of ${file} names ${ROW_SEGMENT} and has no id or row.`, { context: { file, label: call.label } });
    }
  }
  return parsed.data;
}

/** The actions of `file`, or none when it does not exist. Throws `build.example.actions` for a bad file. */
export async function loadActions(file: string): Promise<ExampleAction[]> {
  return (await readActionsFile(file)).actions;
}

/** The reads of `file`, or none when it does not exist. Throws `build.example.actions` for a bad file. */
export async function loadReads(file: string): Promise<ExampleRead[]> {
  return (await readActionsFile(file)).reads;
}

/** The rows of a list answer: the answer array, its `rows`, else its first array field, such as `sessions`. */
function rowsOf(body: unknown): Array<Record<string, unknown>> {
  const fields = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const rows = Array.isArray(body) ? body : (fields['rows'] ?? Object.values(fields).find(Array.isArray));
  return Array.isArray(rows) ? rows.filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null && !Array.isArray(r)) : [];
}

/** The value of `:id` of `action`: its `id`, or the key of the first recorded row that matches. */
function rowValue(action: ExampleRead | ExampleAction, reads: readonly ApiCapture[]): string {
  if (action.id !== undefined) return action.id;
  const row = action.row;
  if (row === undefined) return '';
  const lists = reads.filter((c) => c.method === 'GET' && c.path === row.list && c.status < 300);
  for (const list of lists) {
    const found = rowsOf(list.body).find((r) => Object.entries(row.where).every(([k, v]) => r[k] === v));
    const value = found?.[row.key];
    if (typeof value === 'string' || typeof value === 'number') return encodeURIComponent(String(value));
  }
  throw new LaunchwrightError('build.example.action', `Action "${action.label}" on ${action.page}: no recorded row of ${row.list} matches ${JSON.stringify(row.where)}. Seed one, or visit the page that lists it.`, {
    context: { label: action.label, list: row.list },
  });
}

/** The API path that the recorder sends for `action`, with `:id` filled from the recorded reads. */
export function actionUrlPath(action: ExampleRead | ExampleAction, reads: readonly ApiCapture[]): string {
  if (!action.path.split('/').includes(ROW_SEGMENT)) return action.path;
  const value = rowValue(action, reads);
  return action.path
    .split('/')
    .map((s) => (s === ROW_SEGMENT ? value : s))
    .join('/');
}
