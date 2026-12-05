import { z } from '@launchwrighthq/kernel';

/** The driver kinds of ai-media. The drivers run in Python (`launchwright-ai-media`). */
export const AI_MEDIA_KINDS = [
  'ffmpeg',
  'stt',
  'tts',
  'image',
  'image_edit',
  'video',
  'talking',
  'guard',
  'likeness',
] as const;
export type AiMediaKind = (typeof AI_MEDIA_KINDS)[number];

const driverConfigs = z.record(z.string(), z.record(z.string(), z.unknown()));

/** One driver kind: the default driver and the config of each driver. */
const kindConfig = z.strictObject({
  default: z.string().min(1).optional(),
  drivers: driverConfigs.optional(),
});

/** One role of the model table. `extra` holds the options of the driver call and passes through as it is. */
const modelEntry = z.strictObject({
  driver: z.string().min(1),
  model: z.string().min(1).optional(),
  languages: z.array(z.string().min(1)).optional(),
  extra: z.record(z.string(), z.unknown()).optional(),
});

const roles = z.record(z.string(), modelEntry).optional();

/** The model table: `[<kind>.<role>]` entries. ffmpeg and likeness have no models. */
const modelsConfig = z.strictObject({
  stt: roles,
  tts: roles,
  image: roles,
  image_edit: roles,
  video: roles,
  talking: roles,
  guard: roles,
});

/**
 * One served engine: a `vllm serve` process, or an SGLang server with `family: 'sglang'`. `args`
 * goes to the server after the other flags.
 */
const servedConfig = z.strictObject({
  family: z.enum(['vllm', 'sglang']).optional(),
  model: z.string().min(1),
  servedModelName: z.string().min(1).optional(),
  binary: z.string().min(1).optional(),
  host: z.string().min(1).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  gpuMemoryUtilization: z.number().gt(0).max(1).optional(),
  maxModelLen: z.number().int().positive().optional(),
  tensorParallelSize: z.number().int().positive().optional(),
  dtype: z.string().min(1).optional(),
  args: z.array(z.string()).optional(),
  startupTimeout: z.number().positive().optional(),
  pollSeconds: z.number().min(0).optional(),
});

/**
 * Config section `ai-media`. Python reads the same keys (`AiMediaSettings`), so one project
 * config serves both. `models` holds the model table inline; `modelsFile` names a TOML file.
 * `served` holds the served engines by name.
 */
export const aiMediaConfig = z.strictObject({
  ffmpeg: kindConfig.optional(),
  stt: kindConfig.optional(),
  tts: kindConfig.optional(),
  image: kindConfig.optional(),
  image_edit: kindConfig.optional(),
  video: kindConfig.optional(),
  talking: kindConfig.optional(),
  guard: kindConfig.optional(),
  likeness: kindConfig.optional(),
  models: modelsConfig.optional(),
  modelsFile: z.string().min(1).optional(),
  served: z.record(z.string(), servedConfig).optional(),
});
export type AiMediaConfig = z.infer<typeof aiMediaConfig>;
