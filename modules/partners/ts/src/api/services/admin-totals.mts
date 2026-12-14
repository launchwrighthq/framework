// The cross-partner tool of the operator MCP: `partners_totals` gives the figures of every partner
// in a range, the body of `GET /v1/console/partners-totals`.
import { endpoint } from '@launchwrighthq/api';
import { totalsHandle, totalsInput, totalsSchema } from '../../console/http/totals.mts';

/** The path of the tool under the version, beside the proxy tools of one partner. */
export const TOTALS_PATH = '/console/partner-api/totals';

export const partnersTotalsTool = endpoint({
  summary: 'The figures of every partner in a range: claims, confirmed, earned, owed and paid',
  tags: ['Partner API for operators'],
  input: totalsInput,
  output: totalsSchema,
  permission: 'partners.read',
  mcp: { name: 'partners_totals' },
  meta: { partnerApi: { tool: 'partners_totals', admin: true } },
  handle: totalsHandle,
});
