// The twin routes of tags: the tags of the partner with their counts per kind, a new tag, the tags
// of one row, and delete. A tag on links needs `links.write`, a tag on integrations
// `integrations.write` and a tag on campaigns `campaigns.write`; delete is refused while the tag is
// on a kind that the caller cannot write.
import type { TwinBuilder } from '@launchwrighthq/console';
import { twinEndpoints } from '@launchwrighthq/console';
import { z } from '@launchwrighthq/kernel';
import { granterOf, type PartnerOrg, type PartnerScope, partnerRow } from '../partner/services/kind.mts';
import { TAG_KINDS, type TagKind } from '../schema.mts';
import { PARTNER_TAGS } from '../services/integrations-tokens.mts';
import { partnerError } from '../services/errors.mts';
import { TAG_NAME_MAX, WRITABLE_TAG_KINDS } from '../services/tags.mts';

const twin = twinEndpoints<PartnerOrg>();

const countsSchema = z.object({ links: z.number().int(), integrations: z.number().int(), campaigns: z.number().int() });
const refSchema = z.object({ id: z.string(), name: z.string() });

/** The leaf that writes the tags of a kind. */
const WRITE_LEAF: Record<TagKind, string> = { links: 'links.write', integrations: 'integrations.write', campaigns: 'campaigns.write' };

/** The kinds whose tags the scope may write: every kind for an operator. */
function writable(scope: PartnerScope): Set<TagKind> {
  return new Set(TAG_KINDS.filter((k) => scope.operatorView || scope.permissions.has(WRITE_LEAF[k])));
}

export const listTags = twin({
  id: 'tags.list',
  summary: 'The tags of the partner by name, with the rows of each kind that carry each',
  output: z.object({ rows: z.array(refSchema.extend({ counts: countsSchema })) }),
  async handle({ ctx, scope }) {
    return { rows: await ctx.get(PARTNER_TAGS).list(scope.org.id) };
  },
});

export const createTag = twin({
  id: 'tags.create',
  method: 'POST',
  summary: 'Add a tag on no row; a name that the partner holds gives that tag',
  input: z.object({ name: z.string().max(TAG_NAME_MAX * 2) }),
  output: refSchema,
  async handle({ ctx, scope, input }) {
    return ctx.get(PARTNER_TAGS).create(await partnerRow(ctx, scope), input.name, granterOf(scope).actor);
  },
});

export const setRowTags = twin({
  id: 'tags.set',
  method: 'PUT',
  summary: 'Set the tags of one link, integration or campaign by name; a new name makes its tag',
  input: z.object({ kind: z.enum(TAG_KINDS), rowId: z.uuid(), names: z.array(z.string().max(TAG_NAME_MAX * 2)).max(40) }),
  output: z.object({ rows: z.array(refSchema) }),
  async handle({ ctx, scope, input }) {
    if (!writable(scope).has(input.kind)) throw partnerError(403, 'api.permission.denied', `This call needs the permission ${WRITE_LEAF[input.kind]}`);
    return { rows: await ctx.get(PARTNER_TAGS).setRow(await partnerRow(ctx, scope), input.kind, input.rowId, input.names, granterOf(scope).actor) };
  },
});

export const deleteTag = twin({
  id: 'tags.delete',
  method: 'DELETE',
  summary: 'Delete a tag from every row of every kind',
  input: z.object({ id: z.uuid() }),
  output: z.object({ removed: countsSchema }),
  async handle({ ctx, scope, input }) {
    const kinds = writable(scope);
    if (!WRITABLE_TAG_KINDS.some((k) => kinds.has(k))) throw partnerError(403, 'api.permission.denied', 'This call needs the permission links.write, integrations.write or campaigns.write');
    return { removed: await ctx.get(PARTNER_TAGS).remove(await partnerRow(ctx, scope), input.id, kinds, granterOf(scope).actor) };
  },
});

/** Mounts the tag routes. A read needs the read leaf of any kind with tags; a write checks the leaf of its kind. */
export function mountTagTwins(t: TwinBuilder): void {
  const read = { leaf: ['links.read', 'integrations.read', 'campaigns.read'], operator: 'partners.read' };
  const write = { leaf: ['links.write', 'integrations.write', 'campaigns.write'], operator: 'partners.write' };
  t.mountTwin('/tags', listTags, read);
  t.mountTwin('/tags', createTag, write);
  t.mountTwin('/tags/rows', setRowTags, write);
  t.mountTwin('/tags/:id', deleteTag, write);
}
