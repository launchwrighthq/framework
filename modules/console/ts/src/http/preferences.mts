// GET and PUT /v1/console/preferences/:key: the saved layouts of the signed-in operator.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { z } from '@launchwrighthq/kernel';
import { PREFERENCE_KEY } from '../services/preferences.mts';
import { refusing } from '../services/refusals.mts';
import { preferenceSchema } from '../services/wire.mts';
import { CONSOLE_PREFERENCES } from '../tokens.mts';

const key = z.string().regex(PREFERENCE_KEY, 'Use lower case letters, digits and . _ : -, at most 128 characters');

export const getPreference = endpoint({
  summary: 'Read a saved console preference',
  tags: ['console'],
  input: z.object({ key }),
  output: preferenceSchema,
  permission: 'console.enter',
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    return { key: input.key, value: await ctx.get(CONSOLE_PREFERENCES).get(actor, input.key) };
  },
});

export const putPreference = endpoint({
  summary: 'Save a console preference',
  tags: ['console'],
  input: z.object({ key, value: z.unknown() }),
  output: preferenceSchema,
  permission: 'console.enter',
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    await refusing(() => ctx.get(CONSOLE_PREFERENCES).put(actor, input.key, input.value ?? null));
    return { key: input.key, value: input.value ?? null };
  },
});
