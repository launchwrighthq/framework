// The product cards of the Audience page of the `audience` module. A project passes them to
// `ConsoleApp` as `audienceCards`; the page places each one after the framework card it names.
import { type ComponentType, createContext } from 'react';
import type { ConsoleRange } from './ranges.mts';

/** What a product card gets from the Audience page. */
export interface AudienceCardProps {
  /** The tenant of the brand select, or null for every brand the operator may read. Send it as `tenant=`. */
  tenant: string | null;
  /** The range a card starts on. The card keeps its own range from there. */
  range: ConsoleRange;
  /** The ranges the framework cards offer. */
  ranges: readonly ConsoleRange[];
}

export interface AudienceCardDef {
  /** Unique among the product cards. */
  id: string;
  /**
   * The framework card it follows: `geo`, `engine`, `social`, `source`, `channel`, `devices`,
   * `reach`, `languages`, `seo-queries` or `seo-pages`. The place holds when that card is absent.
   */
  after: string;
  /** The leaf that shows the card. Absent: every reader of the page. */
  permission?: string;
  /** Both columns of the page. Default true. */
  wide?: boolean;
  component: ComponentType<AudienceCardProps>;
}

export const AudienceCardContext = createContext<readonly AudienceCardDef[]>([]);
