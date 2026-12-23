/** @jsxImportSource react */
// The shared parts of the partner pages: money in minor units, dates, the ranges of the partner
// pages, the bot filter of the Overview and the read of one Overview part.
import { type ConsoleRange, isCustomRange, type Poll, usePoll, useConsole, useRangeParam } from '@launchwrighthq/console/react';
import { createContext, useContext } from 'react';
import type { OverviewSection, OverviewView } from '../../http/overview.mts';
import { usePartnerScope } from './scope.tsx';

/** The ranges of the partner pages, in the order of the range picker. */
export const PARTNER_RANGES: readonly ConsoleRange[] = ['all', 'today', 'yesterday', '7d', '30d'];
/** The range of a widget or a page before the viewer picks one. */
export const FIRST_RANGE: ConsoleRange = '30d';

/** A preset of the partner pages or a custom range, else the first range. */
export const partnerRange = (value: string | null | undefined): ConsoleRange => (isCustomRange(value) || PARTNER_RANGES.includes(value as ConsoleRange) ? (value as ConsoleRange) : FIRST_RANGE);

/** The range of a partner page in its URL. */
export const usePageRange = (first: ConsoleRange = FIRST_RANGE, key = 'range'): [ConsoleRange, (range: ConsoleRange) => void] => useRangeParam(first, { key, ranges: PARTNER_RANGES });

const digitsOf = (currency: string): number => new Intl.NumberFormat('en-US', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;

/** Minor units as a sum in the currency, `$2,130.15`. */
export function money(minor: number, currency: string): string {
  const digits = digitsOf(currency);
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(minor / 10 ** digits);
}

/** Minor units as a plain decimal for an input, `50.00`. */
export const decimal = (minor: number, currency: string): string => (minor / 10 ** digitsOf(currency)).toFixed(digitsOf(currency));

/**
 * A decimal that a person typed, in minor units, or null for a text that is not one clear sum. More
 * decimals than the currency has are no sum. A comma before three digits is none either: `1,000`
 * can mean a thousand.
 */
export function minorOf(text: string, currency: string): number | null {
  const typed = /^\d+(?:([.,])(\d+))?$/.exec(text.trim());
  if (typed === null) return null;
  const [, mark, decimals = ''] = typed;
  if (decimals.length > digitsOf(currency) || (mark === ',' && decimals.length === 3)) return null;
  const minor = Math.round(Number(text.trim().replace(',', '.')) * 10 ** digitsOf(currency));
  return Number.isSafeInteger(minor) ? minor : null;
}

/** `Dec 13`, in UTC like the days of the server. */
export const shortDay = (iso: string): string => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** `Dec 13, 09:12`, in UTC. */
export const dayTime = (iso: string): string =>
  new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' });

/** A count in the number format of the reader. */
export const count = (n: number): string => n.toLocaleString('en-US');

/** The bot that the bot filter of the Overview picked, or null for all bots. Outside the Overview: null. */
export const OverviewBot = createContext<string | null>(null);

/**
 * One part of the Overview over one range. Widgets of one part, range and bot share one read. The
 * `campaign` part reads nothing until a campaign is picked.
 */
export function useOverviewPart(section: OverviewSection, range: ConsoleRange | null, link?: string, campaign?: string): Poll<OverviewView> {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const bot = useContext(OverviewBot);
  const query = { range: partnerRange(range), section, ...(bot !== null ? { bot } : {}), ...(link !== undefined ? { link } : {}), ...(campaign !== undefined ? { campaign } : {}) };
  const key = `partners.overview:${scope.path('')}:${JSON.stringify(query)}`;
  return usePoll((signal) => client.get<OverviewView>(scope.path('/overview'), query, signal), 60_000, { key, cacheKey: key, skip: section === 'campaign' && campaign === undefined });
}

/**
 * True when a row holds the figure. The server leaves out a figure that the viewer may not see,
 * and the page then leaves out its column, series or toggle.
 */
export const shows = <T,>(rows: readonly T[] | undefined, key: keyof T): boolean => rows?.some((r) => r[key] !== undefined) === true;
