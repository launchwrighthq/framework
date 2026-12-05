// A fixture route table with endpoints in two versions.
import { routes } from '@launchwrighthq/http';
import { endpoint, z } from '../../src/index.mts';

export const Note = z.object({ id: z.string(), name: z.string(), status: z.enum(['draft', 'published']) });
type NoteRow = z.infer<typeof Note>;

/** The store of the fixture endpoints. `reset()` clears it. */
export const store = {
  rows: new Map<string, NoteRow>(),
  creates: 0,
  reset(): void {
    this.rows = new Map([
      ['c1', { id: 'c1', name: 'Welcome', status: 'draft' }],
      ['c2', { id: 'c2', name: 'Draft', status: 'published' }],
    ]);
    this.creates = 0;
  },
};
store.reset();

export const listNotes = endpoint({
  summary: 'List notes',
  description: 'Gives one page of notes.',
  input: z.object({ q: z.string().optional().describe('A name filter'), page: z.number().int().min(1).default(1) }),
  output: z.object({ items: z.array(Note), page: z.number() }),
  permission: null,
  rateLimit: '3/min',
  mcp: true,
  handle({ input }) {
    const items = [...store.rows.values()].filter((c) => input.q === undefined || c.name.includes(input.q));
    return { items, page: input.page };
  },
});

export const getNote = endpoint({
  summary: 'Get a note',
  input: z.object({ id: z.string() }),
  output: Note,
  permission: 'notes.read',
  mcp: true,
  handle({ input }) {
    const row = store.rows.get(input.id);
    if (row === undefined) throw new Error('missing');
    return row;
  },
});

export const createNote = endpoint({
  summary: 'Create a note',
  input: z.object({ name: z.string().min(2) }),
  output: Note,
  permission: 'notes.write',
  audit: true,
  mcp: true,
  handle({ input }) {
    store.creates += 1;
    const row: NoteRow = { id: `n${store.creates}`, name: input.name, status: 'draft' };
    store.rows.set(row.id, row);
    return row;
  },
});

export const publishNote = endpoint({
  summary: 'Publish a note',
  input: z.object({ id: z.string() }),
  output: Note,
  permission: 'notes.publish',
  audit: { before: (input) => ({ ...store.rows.get(input.id) }) },
  mcp: { confirm: true },
  handle({ input }) {
    const row = store.rows.get(input.id);
    if (row === undefined) throw new Error('missing');
    const next: NoteRow = { ...row, status: 'published' };
    store.rows.set(row.id, next);
    return next;
  },
});

export const brokenOutput = endpoint({
  summary: 'Return a wrong shape',
  output: z.object({ ok: z.boolean() }),
  permission: null,
  handle: () => ({ ok: 'yes' }) as never,
});

export const listNotesV2 = endpoint({
  summary: 'List notes (v2)',
  input: z.object({ cursor: z.string().optional() }),
  output: z.object({ items: z.array(Note), next: z.string().nullable() }),
  permission: null,
  deprecated: true,
  handle: () => ({ items: [...store.rows.values()], next: null }),
});

export const ping = endpoint({ summary: 'Ping', output: z.object({ ok: z.literal(true) }), permission: null, handle: () => ({ ok: true as const }) });

export default routes((r) => {
  r.api({ version: 'v1', auth: 'api-key' }, (a) => {
    a.get('/notes', listNotes);
    a.get('/notes/:id', getNote);
    a.post('/notes', createNote);
    a.post('/notes/:id/publish', publishNote);
    a.get('/broken', brokenOutput);
  });
  r.api({ version: 'v1' }, (a) => {
    a.get('/ping', ping);
  });
  r.api({ version: 'v2', auth: 'api-key' }, (a) => {
    a.get('/notes', listNotesV2);
  });
});
