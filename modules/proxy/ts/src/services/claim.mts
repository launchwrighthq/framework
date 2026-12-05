// The claim filter of an assignment: which listed exits a holder may claim. A project replaces it
// through the `PROXY_CLAIM_FILTER` token.
import type { Candidate } from './rank.mts';
import type { TaskRoute } from './routes.mts';

/** A listed exit that a holder may claim: a candidate with its exit row id. */
export type ClaimCandidate = Candidate & { exitId: string };

export interface ClaimContext {
  route: TaskRoute;
  holder: string;
  subject: string | undefined;
  now: Date;
}

/** True when the holder may claim the exit. The ranking then picks among the exits that pass. */
export type ClaimFilter = (candidate: ClaimCandidate, ctx: ClaimContext) => boolean;

/** An exit below `maxPerExit` live assignments of the task passes. Without `maxPerExit`, every exit passes. */
export const defaultClaimFilter: ClaimFilter = (candidate, { route }) => route.maxPerExit === undefined || candidate.load < route.maxPerExit;
