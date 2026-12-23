// What the module that made a link knows about it: the parameter table, which the claim applies, and
// the target, which the capture answers. A user link has no details: the claim keeps every
// parameter and the app opens its main page.
import type { WriteOptions } from '@launchwrighthq/db';
import { token } from '@launchwrighthq/kernel';
import type { LinkParam, LinkTarget } from './link-params.mts';
import type { LinkRow } from './links.mts';

export interface LinkDetailsReader {
  /** The parameter table of a link, or null for a link that the reader does not know. A claim reads it in its transaction. */
  params(link: LinkRow, opts?: WriteOptions): Promise<readonly LinkParam[] | null>;
  /** The live item that a link opens. Null: the main page. */
  target(link: LinkRow): Promise<LinkTarget | null>;
}

/** The reader of the link details, bound by the module that makes partner links. Unbound: no link has details. */
export const LINK_DETAILS = token<LinkDetailsReader>('referrals.link-details');
