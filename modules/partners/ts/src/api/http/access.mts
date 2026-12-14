// The twin route `PUT /api-access`: the API switch of a partner and its hourly limits per cost
// class. A person with `integrations.write` turns the switch on and off; only an operator sets a
// limit. A limit of null goes back to the default.
import { twinEndpoints } from '@launchwrighthq/console';
import { z } from '@launchwrighthq/kernel';
import { granterOf, type PartnerOrg, partnerRow } from '../../partner/services/kind.mts';
import { API_LIMIT_MAX, limitsOf } from '../../services/api-access.mts';
import { partnerError } from '../../services/errors.mts';
import { PARTNER_API_ACCESS } from '../tokens.mts';

const twin = twinEndpoints<PartnerOrg>();
const limit = z.number().int().min(1).max(API_LIMIT_MAX).nullable().optional();

export const setApiAccess = twin({
  id: 'api.access.set',
  method: 'PUT',
  summary: 'Turn the API of the partner on or off; an operator also sets the hourly limits per cost class',
  input: z.object({ enabled: z.boolean().optional(), lightPerHour: limit, heavyPerHour: limit, writePerHour: limit }),
  output: z.object({ enabled: z.boolean(), limits: z.object({ light: z.number().int(), heavy: z.number().int(), write: z.number().int() }) }),
  async handle({ ctx, scope, input }) {
    const limits = [input.lightPerHour, input.heavyPerHour, input.writePerHour];
    if (!scope.operatorView && limits.some((v) => v !== undefined)) {
      throw partnerError(403, 'partners.api.limits_operator', 'Only an operator sets the API limits of a partner.');
    }
    const after = await ctx.get(PARTNER_API_ACCESS).set(await partnerRow(ctx, scope), input, granterOf(scope).actor);
    return { enabled: after.apiEnabled, limits: limitsOf(after) };
  },
});
