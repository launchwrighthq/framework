// The wire shapes of the bot pages: one bot, its figures, its lease, and the inputs of a request
// and an edit. The partner routes, the operator routes and the API entries share them.
import { z } from '@launchwrighthq/kernel';
import { BOT_STATES } from '../schema.mts';
import { botArtSchema } from '../services/bots-rules.mts';

export const figuresSchema = z.object({ starts: z.number().int(), blocked: z.number().int(), opens: z.number().int(), registered: z.number().int() });

const urlSchema = z.object({ kind: z.enum(['start', 'startapp', 'bare']), url: z.string() });

const faceFields = {
  name: z.string(),
  welcomeText: z.string().nullable(),
  welcomeButton: z.string().nullable(),
  art: botArtSchema.nullable(),
};

export const botSchema = z.object({
  id: z.string(),
  state: z.enum(BOT_STATES),
  reason: z.string().nullable(),
  suggestedUsername: z.string(),
  username: z.string().nullable(),
  telegramBotId: z.string().nullable(),
  ...faceFields,
  note: z.string().nullable(),
  editMode: z.enum(['direct', 'request', 'locked']).nullable(),
  requestId: z.string().nullable(),
  pendingEdit: z.object({ ...faceFields, requestId: z.string() }).nullable(),
  link: z.object({ id: z.string(), code: z.number().int(), urls: z.array(urlSchema) }).nullable(),
  figures: figuresSchema,
  createdAt: z.string(),
  activatedAt: z.string().nullable(),
  deletedAt: z.string().nullable(),
});
export type BotWire = z.infer<typeof botSchema>;

export const leaseSchema = z.object({
  state: z.string(),
  creatingBy: z.string().nullable(),
  botId: z.string().nullable(),
  steps: z.object({
    done: z.array(z.string()),
    failed: z.object({ step: z.string(), message: z.string() }).nullable(),
    photo: z.object({ message: z.string() }).nullable().optional(),
  }),
});

/** The face of a request or an edit. Null text and art are the defaults of the product. */
export const faceInput = {
  name: z.string().trim().min(3).max(64),
  welcomeText: z.string().max(1_000).nullable().default(null),
  welcomeButton: z.string().max(24).nullable().default(null),
  art: botArtSchema.nullable().default(null),
};

export const requestInput = z.object({ ...faceInput, suggestedUsername: z.string().trim().min(1).max(40), note: z.string().max(500).nullable().optional() });

export const editInput = z.object({ id: z.uuid(), ...faceInput, suggestedUsername: z.string().trim().min(1).max(40).optional(), note: z.string().max(500).nullable().optional() });

export const usernameCheckSchema = z.object({ state: z.enum(['invalid', 'taken', 'ours', 'free', 'unknown']), requested: z.boolean() });

export const faceOfInput = (i: { name: string; welcomeText: string | null; welcomeButton: string | null; art: z.infer<typeof botArtSchema> | null }) => ({
  name: i.name,
  welcomeText: i.welcomeText,
  welcomeButton: i.welcomeButton,
  art: i.art,
});
