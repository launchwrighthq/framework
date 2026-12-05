// The prompt folder in the console: each file with its version and hash, the versions of one file,
// and a new override version with a reason and an audit row.
import { endpoint } from '@launchwrighthq/api';
import { refusing } from '@launchwrighthq/console';
import { HttpError, type RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { describeFolder, describeVersions, kindOf, type PromptVersionView } from '../../services/prompt-catalogue.mts';
import { PromptError, type PromptLibrary } from '../../services/prompts.mts';
import { LLM_PROMPT_OVERRIDES } from '../../store/tokens.mts';
import { LLM } from '../../tokens.mts';
import { requireGlobal } from './scope.mts';

const kind = z.enum(['call', 'fragment', 'table', 'schema', 'other']);

export const promptFileSchema = z.object({
  path: z.string(),
  kind,
  name: z.string().nullable(),
  hash: z.string().nullable(),
  usedBy: z.array(z.string()),
  version: z.number().int(),
  onDisk: z.boolean(),
  faults: z.array(z.string()),
});
export type PromptFileRowView = z.infer<typeof promptFileSchema>;

export const promptFolderSchema = z.object({
  /** True when config `llm.prompts.overrides` is on, so a new version takes effect. */
  overrides: z.boolean(),
  rows: z.array(promptFileSchema),
  total: z.number().int(),
});
export type PromptFolderView = z.infer<typeof promptFolderSchema>;

export const promptVersionSchema = z.object({
  version: z.number().int(),
  createdAt: z.string().nullable(),
  body: z.string(),
  hashes: z.record(z.string(), z.string()),
  current: z.boolean(),
  faults: z.array(z.string()),
});

export const promptVersionsSchema = z.object({ path: z.string(), kind, versions: z.array(promptVersionSchema) });
export type PromptVersionsView = z.infer<typeof promptVersionsSchema>;

export const promptWriteResultSchema = z.object({ id: z.string(), version: z.number().int(), hashes: z.record(z.string(), z.string()), reason: z.string() });
export type PromptWriteResultView = z.infer<typeof promptWriteResultSchema>;

/** The folder on disk. 404 `llm.prompts.missing` when config `llm.prompts.dir` is not set. */
function folder(ctx: RequestContext): Promise<PromptLibrary> {
  return refusing(async () => ctx.get(LLM).promptFolder());
}

async function versionsOf(ctx: RequestContext, path: string): Promise<PromptVersionView[]> {
  const base = await folder(ctx);
  const store = ctx.get(LLM_PROMPT_OVERRIDES);
  const [current, rows] = await Promise.all([store.latest(), store.versions(path)]);
  return describeVersions(base, current, path, rows);
}

function knownPath(lib: PromptLibrary, path: string): void {
  if (!lib.files().includes(path)) throw new HttpError(404, 'llm.prompts.not-found', `The prompt folder has no file ${path}`);
}

/** Every file of the prompt folder with its kind, the version in force and the hash of each call. */
export const listPrompts = endpoint({
  summary: 'List the prompt files',
  tags: ['console'],
  input: z.object({ kind: kind.optional() }),
  output: promptFolderSchema,
  permission: 'llm.prompts.read',
  async handle({ input, ctx }) {
    await requireGlobal(ctx, 'llm.prompts.read', 'The prompt folder');
    const base = await folder(ctx);
    const llm = ctx.get(LLM);
    const store = ctx.get(LLM_PROMPT_OVERRIDES);
    const on = llm.config.prompts.overrides;
    const latest = on ? await store.latest() : new Map<string, string>();
    const versions = new Map<string, number>();
    if (on) for (const r of await store.list()) versions.set(r.path, r.version);
    const rows = describeFolder(base.withOverrides(latest), base, versions).filter((f) => input.kind === undefined || f.kind === input.kind);
    return { overrides: on, rows, total: rows.length };
  },
});

const pathInput = z.string().trim().min(1).max(300);

/** The versions of one file: the file on disk as version 0, then each override, with the hashes each gives. */
export const listPromptVersions = endpoint({
  summary: 'List the versions of one prompt file',
  tags: ['console'],
  input: z.object({ path: pathInput }),
  output: promptVersionsSchema,
  permission: 'llm.prompts.read',
  async handle({ input, ctx }) {
    await requireGlobal(ctx, 'llm.prompts.read', 'The prompt folder');
    knownPath(await ctx.get(LLM).library(), input.path);
    const versions = await versionsOf(ctx, input.path);
    return {
      path: input.path,
      kind: kindOf(input.path),
      versions: versions.map((v) => ({ ...v, createdAt: v.createdAt === null ? null : v.createdAt.toISOString() })),
    };
  },
});

const putInput = z.object({ path: pathInput, body: z.string().min(1).max(200_000), reason: z.string().trim().min(1).max(500) });

/**
 * Stores a new override version of one file. The text must pass the format with the other files
 * of the folder (400 `llm.prompts.invalid` with the faults). Needs config `llm.prompts.overrides`
 * (else 409 `llm.prompts.inactive`) and `llm.prompts.write` through a global role (else 403
 * `llm.prompts.global`). The audit row has the version and hashes before and after, and the reason.
 */
export const putPromptVersion = endpoint({
  summary: 'Add a version of one prompt file',
  tags: ['console'],
  input: putInput,
  output: promptWriteResultSchema,
  permission: 'llm.prompts.write',
  audit: {
    action: 'llm.prompts.write',
    entity: 'llm.prompts',
    entityId: (input) => input.path,
    async before(input, ctx) {
      const current = (await versionsOf(ctx, input.path)).find((v) => v.current);
      return current === undefined ? null : { version: current.version, hashes: current.hashes };
    },
  },
  async handle({ input, ctx }) {
    await requireGlobal(ctx, 'llm.prompts.write', 'The prompt folder');
    const llm = ctx.get(LLM);
    if (!llm.config.prompts.overrides) {
      throw new HttpError(409, 'llm.prompts.inactive', 'Config llm.prompts.overrides is off, so a new version would not take effect');
    }
    const base = await folder(ctx);
    knownPath(await llm.library(), input.path);
    let saved;
    try {
      saved = await ctx.get(LLM_PROMPT_OVERRIDES).put(base, input.path, input.body);
    } catch (err) {
      if (err instanceof PromptError) throw new HttpError(400, 'llm.prompts.invalid', err.message, { cause: err });
      throw err;
    }
    const version = (await versionsOf(ctx, input.path)).find((v) => v.version === saved.version);
    return { id: input.path, version: saved.version, hashes: version?.hashes ?? {}, reason: input.reason };
  },
});
