import { LaunchwrightError, z } from '@launchwrighthq/kernel';

// The patterns of contracts/storage-keys.schema.json. tests/unit/keys.test.mts checks that they match the file.

/** The name of a template, for example `media.poster`. */
export const TEMPLATE_NAME_PATTERN = '^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)*$';
/**
 * A template: segments separated by `/`. A segment is literal text or a placeholder `{name}`,
 * where `name` starts with a lower-case letter, for example `{tenant}` or `{day}`. A literal
 * segment holds letters of either case, digits, `.`, `_`, `-` and `=`. It may start with one dot,
 * but it is never `.` or `..`.
 */
export const TEMPLATE_PATTERN =
  '^(\\{[a-z][A-Za-z0-9_]*\\}|\\.?[A-Za-z0-9][A-Za-z0-9._=-]*)(/(\\{[a-z][A-Za-z0-9_]*\\}|\\.?[A-Za-z0-9][A-Za-z0-9._=-]*))*$';
/** A template of tenant scope that is private must match this: it starts with `{tenant}`. */
export const TENANT_TEMPLATE_PATTERN = '^\\{tenant\\}(/|$)';
/** A key that a template made. A segment may start with one dot and may hold `=`, but it is never `.` or `..`. */
export const KEY_PATTERN = '^\\.?[A-Za-z0-9_=-][A-Za-z0-9._=-]*(/\\.?[A-Za-z0-9_=-][A-Za-z0-9._=-]*)*$';
/** A key must not match this: a generation of 0 or with a leading zero. */
export const KEY_NOT_PATTERN = '\\.g0[0-9]*(\\.|/|$)';
/** A content type in a presign rule. `*` is a wildcard, for example `image/*`. */
export const CONTENT_TYPE_PATTERN = '^[a-z]+/[a-z0-9.+*-]+$';

/** The placeholders of the common templates. A template may use any other `{name}`. */
export const KEY_VARIABLES = ['tenant', 'module', 'id'] as const;
export type KeyVariable = (typeof KEY_VARIABLES)[number];
/** The values of the placeholders, by name. A number is written in decimal. */
export type KeyVars = Readonly<Record<string, string | number>>;

/** The default longest life of a presigned URL, by method. */
export const DEFAULT_MAX_TTL = { get: 3600, put: 900 } as const;
/** The longest life of any presigned URL: 7 days, the S3 limit. */
export const MAX_EXPIRES_IN = 604800;

const SEGMENT = /^\.?[A-Za-z0-9_=-][A-Za-z0-9._=-]*$/;
const KEY = new RegExp(KEY_PATTERN);
const KEY_NOT = new RegExp(KEY_NOT_PATTERN);
const TEMPLATE = new RegExp(TEMPLATE_PATTERN);
const TENANT_TEMPLATE = new RegExp(TENANT_TEMPLATE_PATTERN);
const PLACEHOLDER = /^\{([a-z][A-Za-z0-9_]*)\}$/;
const GENERATION = /^\.g[1-9][0-9]*$/;

const presignRule = z.strictObject({
  maxTtlSeconds: z.number().int().min(1).max(MAX_EXPIRES_IN),
  maxBytes: z.number().int().min(1).optional(),
  contentTypes: z.array(z.string().regex(new RegExp(CONTENT_TYPE_PATTERN))).optional(),
});

/** One template of `contracts/storage-keys.schema.json` (`$defs.template`). */
export const keyTemplateSchema = z
  .strictObject({
    template: z.string().regex(TEMPLATE),
    generation: z.boolean().optional(),
    visibility: z.enum(['public', 'private']),
    /** `global`: the key belongs to no tenant, so a private template needs no `{tenant}`. Default `tenant`. */
    scope: z.enum(['tenant', 'global']).optional(),
    presign: z.strictObject({ get: presignRule.optional(), put: presignRule.optional() }).optional(),
  })
  .refine((t) => t.visibility === 'public' || t.scope === 'global' || TENANT_TEMPLATE.test(t.template), {
    message: 'a private template starts with {tenant}, so a key never crosses a tenant. Set scope "global" for a key of no tenant.',
    path: ['template'],
  });
export type KeyTemplate = z.infer<typeof keyTemplateSchema>;
export type PresignRule = z.infer<typeof presignRule>;

/** The templates of a project, by name (`templates` of the contract). */
export const keyTemplatesSchema = z.record(z.string().regex(new RegExp(TEMPLATE_NAME_PATTERN)), keyTemplateSchema);

/** Throws `storage.key.invalid` when `key` breaks the key rule of the contract. */
export function assertKey(key: string): string {
  if (!KEY.test(key) || KEY_NOT.test(key)) {
    throw new LaunchwrightError('storage.key.invalid', `"${key}" is not a valid storage key`, { context: { key } });
  }
  return key;
}

/**
 * Throws `storage.key.invalid` when `prefix` cannot start a valid key.
 * An empty prefix is valid unless `nonEmpty` is set.
 */
export function assertPrefix(prefix: string, nonEmpty = false): string {
  if (prefix === '') {
    if (nonEmpty) {
      throw new LaunchwrightError('storage.prefix.empty', 'An empty prefix selects every object. Give a prefix.', {
        context: { prefix },
      });
    }
    return prefix;
  }
  const body = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
  if (!KEY.test(body)) {
    throw new LaunchwrightError('storage.key.invalid', `"${prefix}" is not a valid key prefix`, { context: { prefix } });
  }
  return prefix;
}

/** Throws `storage.presign.expires` unless `expiresIn` is an integer from 1 to 604800. */
export function assertExpiresIn(expiresIn: number): number {
  if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > MAX_EXPIRES_IN) {
    throw new LaunchwrightError(
      'storage.presign.expires',
      `expiresIn must be an integer from 1 to ${MAX_EXPIRES_IN} seconds, not ${expiresIn}`,
      { context: { expiresIn } },
    );
  }
  return expiresIn;
}

/**
 * Adds the generation suffix `.g<n>` before the last extension of the last segment.
 * A suffix that is already there is replaced: `poster.g2.jpg` with 3 gives `poster.g3.jpg`.
 */
export function withGeneration(key: string, n: number): string {
  assertKey(key);
  if (!Number.isInteger(n) || n < 1) {
    throw new LaunchwrightError('storage.key.generation', `A generation is an integer of 1 or more, not ${n}`, {
      context: { key, generation: n },
    });
  }
  const cut = key.lastIndexOf('/') + 1;
  const dir = key.slice(0, cut);
  const segment = key.slice(cut);
  const dot = segment.lastIndexOf('.');
  let stem = dot > 0 ? segment.slice(0, dot) : segment;
  // `poster.g2` has a generation and no extension.
  const ext = dot > 0 && !GENERATION.test(segment.slice(dot)) ? segment.slice(dot) : '';
  const old = stem.lastIndexOf('.');
  if (old > 0 && GENERATION.test(stem.slice(old))) stem = stem.slice(0, old);
  return assertKey(`${dir}${stem}.g${n}${ext}`);
}

/**
 * Makes a key from a template and the values of its placeholders.
 * A variable that the template does not use, or a placeholder without a value, throws.
 * A template object with `generation: true` needs `opts.generation`; one without it refuses it.
 */
export function storageKey(template: string | KeyTemplate, vars: KeyVars, opts: { generation?: number } = {}): string {
  const def = typeof template === 'string' ? undefined : template;
  const text = typeof template === 'string' ? template : template.template;
  if (!TEMPLATE.test(text)) {
    throw new LaunchwrightError('storage.template.invalid', `"${text}" is not a valid key template`, {
      context: { template: text },
    });
  }
  const segments = text.split('/');
  const used = new Set(segments.map((s) => PLACEHOLDER.exec(s)?.[1]).filter((v): v is string => v !== undefined));
  for (const name of Object.keys(vars)) {
    if (!used.has(name)) {
      throw new LaunchwrightError(
        'storage.key.unknown_variable',
        `Template "${text}" has no placeholder {${name}}. It uses: ${[...used].map((u) => `{${u}}`).join(', ') || 'none'}.`,
        { context: { template: text, variable: name } },
      );
    }
  }
  const key = segments
    .map((segment) => {
      const name = PLACEHOLDER.exec(segment)?.[1];
      if (name === undefined) return segment;
      const raw = Object.hasOwn(vars, name) ? vars[name] : undefined;
      if (raw === undefined) {
        throw new LaunchwrightError('storage.key.missing_variable', `Template "${text}" needs a value for {${name}}`, {
          context: { template: text, variable: name },
        });
      }
      const value = String(raw);
      if (!SEGMENT.test(value)) {
        throw new LaunchwrightError(
          'storage.key.invalid_value',
          `The value of {${name}} must be letters, digits, dot, underscore, dash or "=", with at most one leading dot`,
          { context: { template: text, variable: name } },
        );
      }
      return value;
    })
    .join('/');
  assertKey(key);
  const wantsGeneration = def?.generation === true;
  if (opts.generation === undefined) {
    if (wantsGeneration) {
      throw new LaunchwrightError('storage.key.generation', `Template "${text}" is generation-keyed. Give a generation.`, {
        context: { template: text },
      });
    }
    return key;
  }
  if (def !== undefined && !wantsGeneration) {
    throw new LaunchwrightError('storage.key.generation', `Template "${text}" is not generation-keyed`, {
      context: { template: text },
    });
  }
  return withGeneration(key, opts.generation);
}

/** A presign request that the rules of a template check. */
export interface PresignRequest {
  method: 'GET' | 'PUT';
  /** The default is the longest life that the rule allows. */
  expiresIn?: number;
  contentType?: string;
  /** PUT: the size of the body. A rule with `maxBytes` needs it. */
  contentLength?: number;
}

function matchesType(pattern: string, value: string): boolean {
  if (pattern === value) return true;
  if (!pattern.includes('*')) return false;
  const re = new RegExp(`^${pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\/-]/g, '\\$&')).join('[^/]*')}$`);
  return re.test(value);
}

/**
 * Checks a presign request against the rules of a template and returns the life of the URL.
 * Throws `storage.presign.refused` for a request outside the rules.
 */
export function checkPresign(def: KeyTemplate, req: PresignRequest): number {
  const method = req.method === 'GET' ? 'get' : 'put';
  const rule = def.presign?.[method];
  const max = rule?.maxTtlSeconds ?? DEFAULT_MAX_TTL[method];
  const refuse = (reason: string): never => {
    throw new LaunchwrightError('storage.presign.refused', `Presign ${req.method} for "${def.template}" refused: ${reason}`, {
      context: { template: def.template, method: req.method },
    });
  };
  const expiresIn = req.expiresIn ?? max;
  assertExpiresIn(expiresIn);
  if (expiresIn > max) refuse(`expiresIn ${expiresIn} is more than ${max} seconds`);
  if (method === 'put' && rule) {
    if (rule.contentTypes) {
      if (req.contentType === undefined) refuse(`a content type is required (${rule.contentTypes.join(', ')})`);
      else if (!rule.contentTypes.some((p) => matchesType(p, req.contentType as string))) {
        refuse(`content type "${req.contentType}" is not one of ${rule.contentTypes.join(', ')}`);
      }
    }
    if (rule.maxBytes !== undefined) {
      if (req.contentLength === undefined) refuse(`a content length is required (at most ${rule.maxBytes} bytes)`);
      else if (req.contentLength > rule.maxBytes) refuse(`content length ${req.contentLength} is more than ${rule.maxBytes} bytes`);
    }
  }
  return expiresIn;
}
