// The Links, Stats and Goals groups of the partner API. Each entry runs the twin route of its
// console page; a Stats entry runs one part of the Overview.
import { z } from '@launchwrighthq/kernel';
import { createGoal, listGoals, removeGoal, updateGoal } from '../../http/goals.mts';
import { archiveLink, createLink, getLink, listLinks, purgeLink, restoreLink, updateLink } from '../../http/links.mts';
import { getOverview, type OverviewSection, overviewSchema } from '../../http/overview.mts';
import type { CostClass } from '../../services/api-access.mts';
import { rangeField } from '../../services/facts-range.mts';
import { apiEntry, fromTwin, type PartnerApiEntry } from './catalogue.mts';

const LINK_EXAMPLE = {
  id: '0193a5f4-7c1e-7b2a-9d3e-5f6a7b8c9d40',
  code: 1,
  name: 'Spring',
  kind: 'direct',
  target: null,
  opensTelegram: false,
  offer: null,
  goalPrompt: null,
  params: [{ name: 'utm_source', enabled: true, required: true }],
  faces: [{ kind: 'web', url: 'https://app.example.com/?ref=Ab3dE' }],
  tags: [{ id: '0193a5f4-7c1e-7b2a-9d3e-5f6a7b8c9d41', name: 'spring' }],
  counts: { opens: 120, newUsers: 14, goalMet: 6, revenueMinor: 4900, lastEventAt: '2026-12-01T10:00:00.000Z', missingParams: 0 },
  createdAt: '2026-11-20T09:00:00.000Z',
  archivedAt: null,
};

const links: PartnerApiEntry[] = [
  fromTwin(listLinks, {
    group: 'links',
    path: '/links',
    tool: 'links_list',
    leaf: 'links.read',
    examples: [{ query: { range: '30d' }, output: { rows: [LINK_EXAMPLE], live: 1, max: 50, missingParams: 0, currency: 'USD' } }],
  }),
  fromTwin(getLink, { group: 'links', path: '/links/:id', tool: 'links_get', leaf: 'links.read' }),
  fromTwin(createLink, {
    group: 'links',
    path: '/links',
    tool: 'links_create',
    leaf: 'links.write',
    examples: [{ body: { name: 'Spring', params: [{ name: 'utm_source', required: true }] }, output: LINK_EXAMPLE }],
  }),
  fromTwin(updateLink, { group: 'links', path: '/links/:id', tool: 'links_update', leaf: 'links.write' }),
  fromTwin(archiveLink, { group: 'links', path: '/links/:id/archive', tool: 'links_archive', leaf: 'links.write' }),
  fromTwin(restoreLink, { group: 'links', path: '/links/:id/restore', tool: 'links_restore', leaf: 'links.write' }),
  fromTwin(purgeLink, { group: 'links', path: '/links/:id', tool: 'links_delete', leaf: 'links.write', confirm: true }),
];

const statsInput = z.object({ range: rangeField, link: z.uuid().optional().describe('The id of one link. Absent: every link.') });

/** A Stats entry: one part of the Overview of the partner, in a range, narrowed to one link. */
function statsEntry(tool: string, path: string, section: OverviewSection, summary: string, cost: CostClass = 'light'): PartnerApiEntry {
  return apiEntry({
    group: 'stats',
    method: 'GET',
    path,
    tool,
    leaf: 'overview.read',
    cost,
    summary,
    input: statsInput,
    output: overviewSchema,
    handle: ({ input, ctx, scope }) => getOverview.def.handle({ input: { ...input, section }, ctx, scope }),
  });
}

const stats: PartnerApiEntry[] = [
  statsEntry('stats_totals', '/stats/totals', 'tiles', 'The totals of a range: opens, new users, goals met, payments and revenue, with the prior period'),
  statsEntry('stats_daily', '/stats/daily', 'daily', 'New users, goals met and first payments per day'),
  apiEntry({
    group: 'stats',
    method: 'GET',
    path: '/stats/breakdown',
    tool: 'stats_breakdown',
    leaf: 'overview.read',
    cost: 'heavy',
    summary: 'The users and the revenue of a range by country or by link',
    input: statsInput.extend({ by: z.enum(['country', 'link']).default('country') }),
    output: overviewSchema,
    handle: ({ input, ctx, scope }) => getOverview.def.handle({ input: { range: input.range, link: input.link, section: input.by === 'link' ? 'links' : 'geo' }, ctx, scope }),
  }),
  statsEntry('stats_active', '/stats/active', 'active', 'Active, new and returning users per day'),
  fromTwin(listGoals, { group: 'stats', path: '/stats/goals', tool: 'stats_goals', leaf: 'goals.read', summary: 'The users who met each goal' }),
  statsEntry('stats_funnels', '/stats/funnels', 'funnels', 'The people at each step of each funnel of the product', 'heavy'),
];

const goals: PartnerApiEntry[] = [
  fromTwin(listGoals, { group: 'goals', path: '/goals', tool: 'goals_list', leaf: 'goals.read' }),
  fromTwin(createGoal, { group: 'goals', path: '/goals', tool: 'goals_create', leaf: 'goals.write' }),
  fromTwin(updateGoal, { group: 'goals', path: '/goals/:number', tool: 'goals_update', leaf: 'goals.write' }),
  fromTwin(removeGoal, { group: 'goals', path: '/goals/:number', tool: 'goals_delete', leaf: 'goals.write', confirm: true }),
];

export const GROWTH_ENTRIES: readonly PartnerApiEntry[] = [...links, ...stats, ...goals];
