// The MCP prompts of the partner server. A prompt names the tools it asks the assistant to call;
// a caller who may not call one of them does not see the prompt. A product adds its own prompts.
import type { McpPrompt } from '@launchwrighthq/api';
import { LaunchwrightError } from '@launchwrighthq/kernel';

export interface PartnerPrompt extends McpPrompt {
  /** The tools that the text asks for. */
  readonly tools: readonly string[];
}

const RANGE_ARGS = [
  { name: 'range', description: 'today, yesterday, 7d, 30d or all. Default 30d.' },
  { name: 'link', description: 'The id of one link. Default: every link.' },
];

const rangeOf = (args: Readonly<Record<string, string>>): string => args.range ?? '30d';
const linkOf = (args: Readonly<Record<string, string>>): string => (args.link !== undefined ? ` Narrow every call to the link ${args.link}.` : '');

/** The framework prompts. */
export const FRAMEWORK_PROMPTS: readonly PartnerPrompt[] = [
  {
    name: 'analyze_links',
    title: 'Analyze my links',
    description: 'Compare the links by opens, new users, goals met and revenue, and name the best and the weakest.',
    arguments: RANGE_ARGS,
    tools: ['links_list', 'stats_breakdown'],
    text: (args) =>
      `Call links_list with range ${rangeOf(args)}, then stats_breakdown by link for the same range.${linkOf(args)} Rank the links by new users and by revenue, name the best and the weakest link, and give one change for the weakest.`,
  },
  {
    name: 'traffic_sources',
    title: 'Where my users come from',
    description: 'The countries and the links that bring the users, with their share.',
    arguments: RANGE_ARGS,
    tools: ['stats_breakdown', 'stats_totals'],
    text: (args) =>
      `Call stats_totals and stats_breakdown by country with range ${rangeOf(args)}.${linkOf(args)} Give the share of new users of each country and say which sources grow.`,
  },
  {
    name: 'campaign_roi',
    title: 'Return on my campaigns',
    description: 'Compare the campaigns by cost per lead, cost per payer, return, ROI and payback, and name the best and the weakest.',
    arguments: [RANGE_ARGS[0] as (typeof RANGE_ARGS)[number]],
    tools: ['campaigns_list', 'campaigns_get'],
    text: (args) =>
      `Call campaigns_list with range ${rangeOf(args)}. Rank the campaigns by ROI and by cost per lead. Call campaigns_get for the best and the weakest, and give the payback day and the LTV by lead age of each. Money is in USD minor units: divide by 100. End with one change for the weakest campaign.`,
  },
  {
    name: 'weekly_report',
    title: 'Weekly report',
    description: 'The figures of the last 7 days against the 7 days before, with the goals met.',
    arguments: [RANGE_ARGS[1] as (typeof RANGE_ARGS)[number]],
    tools: ['stats_totals', 'stats_daily', 'stats_goals'],
    text: (args) =>
      `Call stats_totals and stats_daily with range 7d, and stats_goals.${linkOf(args)} Write a short weekly report: opens, new users, goals met and revenue against the prior week, then the day with the most new users.`,
  },
];

const NAME = /^[a-z][a-z0-9_]{1,63}$/;

/** The prompts of the partner server: the framework prompts, then each prompt of the product. */
export class PartnerPromptRegistry {
  private readonly prompts: PartnerPrompt[] = [...FRAMEWORK_PROMPTS];

  /** Adds prompts. A bad name or a second prompt of one name throws `partners.api.prompt`. */
  register(...prompts: PartnerPrompt[]): this {
    for (const prompt of prompts) {
      if (!NAME.test(prompt.name) || this.prompts.some((p) => p.name === prompt.name)) {
        throw new LaunchwrightError('partners.api.prompt', `MCP prompt ${prompt.name} is not a new snake case name.`, { context: { prompt: prompt.name } });
      }
      this.prompts.push(prompt);
    }
    return this;
  }

  list(): readonly PartnerPrompt[] {
    return this.prompts;
  }
}
