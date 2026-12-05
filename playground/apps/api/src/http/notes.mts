import { endpoint, z } from '@launchwrighthq/api';
import { DYNAMIC_CONFIG } from '@launchwrighthq/config';
import { DB, TENANT_SCOPE } from '@launchwrighthq/db';
import type { RequestContext } from '@launchwrighthq/http';
import { notesOf, writeNote } from '../modules/notes/index.mts';
import { typedConfig } from '../modules/settings/index.mts';

const Note = z.object({ id: z.string(), title: z.string() });

function listOf(ctx: RequestContext): Promise<Array<{ id: string; title: string }>> {
  return notesOf(ctx.get(DB), ctx.get(TENANT_SCOPE));
}

export const listNotes = endpoint({
  summary: 'List the notes of the tenant',
  output: z.object({ items: z.array(Note) }),
  permission: 'notes.read',
  async handle({ ctx }) {
    const pageSize = typedConfig(ctx.get(DYNAMIC_CONFIG)).notes.page_size();
    return { items: (await listOf(ctx)).slice(0, pageSize) };
  },
});

export const createNote = endpoint({
  summary: 'Write a note',
  input: z.object({ title: z.string().min(1).max(200) }),
  output: Note,
  permission: 'notes.write',
  rateLimit: 'notes.write',
  audit: true,
  async handle({ input, ctx }) {
    return writeNote(ctx.get(DB), ctx.get(TENANT_SCOPE), input.title);
  },
});

/** Version 2 gives the list as `data` with a `total`. */
export const listNotesV2 = endpoint({
  summary: 'List the notes of the tenant, with a total',
  output: z.object({ data: z.array(Note), total: z.number().int() }),
  permission: 'notes.read',
  async handle({ ctx }) {
    const data = await listOf(ctx);
    return { data, total: data.length };
  },
});
