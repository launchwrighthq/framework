// The console endpoints that only the composer needs: the criteria, the
// live count, the translation draft and the templates.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { HttpError } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { CAMPAIGN_STATES, type TemplateRow } from '../../schema.mts';
import { audienceSchema } from '../../services/audience.mts';
import { messageSchema, wordsSchema } from '../../services/words.mts';
import { BROADCAST_CRITERIA, BROADCAST_GROUPS, BROADCAST_TEMPLATES, BROADCAST_TRANSLATOR, BROADCASTS } from '../../tokens.mts';

const LOCALE = z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/);

export const templateSchema = z.object({ id: z.string(), name: z.string(), channels: z.array(z.string()), words: wordsSchema, updatedAt: z.string() });
export type TemplateView = z.infer<typeof templateSchema>;

const templateView = (t: TemplateRow): TemplateView => ({ id: t.id, name: t.name, channels: t.channels, words: t.words, updatedAt: t.updatedAt.toISOString() });

/** `GET /broadcasts/options`: the criteria with their value schema, the channels, the states and the A/B tests that a campaign may name. */
export const composerOptions = endpoint({
  summary: 'List the criteria, channels and states of the composer',
  tags: ['console'],
  output: z.object({
    criteria: z.array(z.object({ key: z.string(), label: z.string(), schema: z.unknown() })),
    channels: z.array(z.string()),
    states: z.array(z.string()),
    translate: z.boolean(),
    abtests: z.boolean(),
  }),
  permission: 'broadcasts.read',
  async handle({ ctx }) {
    return {
      criteria: ctx.get(BROADCAST_CRITERIA).list(),
      channels: [...ctx.get(BROADCASTS).channels],
      states: [...CAMPAIGN_STATES],
      translate: ctx.container.has(BROADCAST_TRANSLATOR),
      abtests: ctx.container.has(BROADCAST_GROUPS),
    };
  },
});

/** `POST /broadcasts/audience/count`: the people that the criteria give now. */
export const countAudience = endpoint({
  summary: 'Count the people of an audience now',
  tags: ['console'],
  input: audienceSchema,
  output: z.object({ count: z.number().int() }),
  permission: 'broadcasts.read',
  async handle({ input, ctx }) {
    return { count: await ctx.get(BROADCASTS).count(rbacActor(ctx).tenantId, input) };
  },
});

/** `POST /broadcasts/translate`: a draft of one message in each target locale, through `llm`. */
export const translateMessage = endpoint({
  summary: 'Draft a message in other locales with the llm module',
  tags: ['console'],
  input: z.object({ from: LOCALE, to: z.array(LOCALE).min(1).max(30), message: messageSchema }),
  output: z.object({ drafts: z.record(z.string(), messageSchema) }),
  permission: 'broadcasts.write',
  errors: [{ status: 501, code: 'broadcasts.translate.unavailable', description: 'The app has no llm module.' }],
  async handle({ input, ctx }) {
    if (!ctx.container.has(BROADCAST_TRANSLATOR)) throw new HttpError(501, 'broadcasts.translate.unavailable', 'A translation draft needs the llm module.');
    return { drafts: await ctx.get(BROADCAST_TRANSLATOR).translate(input.message, input.from, input.to) };
  },
});

export const listTemplates = endpoint({
  summary: 'List the saved templates of the tenant',
  tags: ['console'],
  output: z.object({ rows: z.array(templateSchema) }),
  permission: 'broadcasts.read',
  async handle({ ctx }) {
    return { rows: (await ctx.get(BROADCAST_TEMPLATES).list(rbacActor(ctx).tenantId)).map(templateView) };
  },
});

export const createTemplate = endpoint({
  summary: 'Save a template',
  tags: ['console'],
  input: z.object({ name: z.string().min(1).max(120), channels: z.array(z.string().min(1)).min(1), words: wordsSchema }),
  output: templateSchema,
  permission: 'broadcasts.templates.write',
  status: 201,
  audit: true,
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    return templateView(await ctx.get(BROADCAST_TEMPLATES).create(actor.tenantId, { ...input, createdBy: actor.userId }));
  },
});

export const updateTemplate = endpoint({
  summary: 'Change a template',
  tags: ['console'],
  input: z.object({ id: z.uuid(), name: z.string().min(1).max(120).optional(), channels: z.array(z.string().min(1)).min(1).optional(), words: wordsSchema.optional() }),
  output: templateSchema,
  permission: 'broadcasts.templates.write',
  audit: true,
  async handle({ input, ctx }) {
    const { id, ...patch } = input;
    const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    return templateView(await ctx.get(BROADCAST_TEMPLATES).update(rbacActor(ctx).tenantId, id, clean));
  },
});

export const deleteTemplate = endpoint({
  summary: 'Delete a template',
  tags: ['console'],
  input: z.object({ id: z.uuid() }),
  output: z.object({ deleted: z.literal(true) }),
  permission: 'broadcasts.templates.write',
  audit: true,
  async handle({ input, ctx }) {
    await ctx.get(BROADCAST_TEMPLATES).remove(rbacActor(ctx).tenantId, input.id);
    return { deleted: true as const };
  },
});
