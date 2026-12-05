// The types that the parts of the llm service share: one attempt, its outcome and its ledger facts.
import type { ChatDriver, StopReason } from '../drivers/chat/contract.mts';
import type { CallOptions } from './manager.mts';
import type { Profile } from './profiles.mts';
import type { RenderedPrompt } from './prompts.mts';
import type { RouteLink } from './routing.mts';
import type { Usage } from './types.mts';

/** The drivers that one profile builds. A driver without chat support has no `chat`. */
export type Drivers = { chat?: ChatDriver };

export interface Attempt {
  profile: Profile;
  link: RouteLink;
  model: string;
  apiKey: string | undefined;
  position: number;
  attempt: number;
  /** Aborts when the caller aborts or the attempt timeout of the task fires. */
  signal: AbortSignal | undefined;
}

export interface Outcome<T> {
  value: T;
  usage: Usage;
  model: string;
  responseChars: number;
  /** The stop reason of a chat answer. Absent for any other value. */
  stopReason?: StopReason | undefined;
}

/** The facts of a call that every ledger row of the call repeats. */
export interface RowBase {
  task: string;
  requestChars: number;
  prompt?: RenderedPrompt | undefined;
  opts: CallOptions;
}

/** Where one attempt ran: the profile, the model, the link position and the attempt number. */
export interface AttemptPlace {
  profile: Profile;
  model: string;
  position: number;
  attempt: number;
}
