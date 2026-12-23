// A route table with file uploads. It sits outside `routes.mts`, whose every export `lw contract` reads.
import { routes } from '@launchwrighthq/http';
import { endpoint, z } from '../../src/index.mts';

/** Answers what the handler read: the input, the media type and the byte count of the body. */
export const putFile = endpoint({
  summary: 'Replace a file',
  input: z.object({ id: z.string(), size: z.number().optional() }),
  output: z.object({ id: z.string(), size: z.number().nullable(), type: z.string(), bytes: z.number() }),
  permission: 'notes.write',
  upload: 'binary',
  async handle({ input, ctx }) {
    const body = await ctx.req.arrayBuffer();
    return { id: input.id, size: input.size ?? null, type: ctx.req.headers.get('content-type') ?? '', bytes: body.byteLength };
  },
});

/** Answers the count of the files and the `note` field of the form. */
export const postForm = endpoint({
  summary: 'Send a form',
  output: z.object({ files: z.number(), note: z.string() }),
  permission: 'notes.write',
  upload: 'multipart',
  async handle({ ctx }) {
    const form = await ctx.req.formData();
    return { files: form.getAll('file').length, note: String(form.get('note')) };
  },
});

export default routes((r) =>
  r.api({ version: 'v1', auth: 'api-key' }, (a) => {
    a.put('/files/:id', putFile);
    a.post('/forms', postForm);
  }),
);
