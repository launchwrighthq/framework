// A route table with a gated endpoint. It sits outside `routes.mts`, whose every export `lw contract` reads.
import { HttpError, routes } from '@launchwrighthq/http';
import { endpoint, z } from '../../src/index.mts';
import { Note } from './routes.mts';

/** The gate of `gatedNote`: `refuse` makes it throw 403 `account.pending`; `calls` counts its runs. */
export const gate = { refuse: false, calls: 0 };

export const gatedNote = endpoint({
  summary: 'Create a gated note',
  input: z.object({ name: z.string().min(2) }),
  output: Note,
  permission: 'notes.write',
  mcp: true,
  gate() {
    gate.calls += 1;
    if (gate.refuse) throw new HttpError(403, 'account.pending', 'The account waits for approval');
  },
  handle: ({ input }) => ({ id: 'g1', name: input.name, status: 'draft' as const }),
});

/** A table outside the default one, for `bootApi(config, env, [gatedTable])`. */
export const gatedTable = routes((r) => r.api({ version: 'v1', auth: 'api-key' }, (a) => a.post('/gated', gatedNote)));
