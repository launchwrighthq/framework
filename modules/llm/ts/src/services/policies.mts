// The decisions of the llm service that a project can replace by token: the failover after a
// failed attempt, the built-in answer check and the walk of the chain links.
import type { LlmConfig } from '../config.mts';
import type { ChatCall, ChatResult } from '../drivers/chat/contract.mts';
import { failsOver, LlmError, retriesSame } from './errors.mts';
import type { TaskLimits } from './limits.mts';
import type { RouteLink, RouteSource } from './routing.mts';

/** What follows a failed attempt: a retry of the same link after `waitMs`, the next link, or a stop that throws the error. */
export type FailoverAction = { action: 'retry'; waitMs: number } | { action: 'next' } | { action: 'stop' };

export interface FailoverInput {
  err: LlmError;
  /** 1 is the first attempt on the link. */
  attempt: number;
  /** The limits of the call: the task limits with the call limits over them. */
  limits: TaskLimits;
  retry: LlmConfig['retry'];
  /** The wait before the retry after `attempt`: the provider wait when given, else the backoff with jitter. */
  backoffMs: (attempt: number, retryAfterMs: number | undefined) => number;
}

/** Decides what follows a failed attempt. The budget check of the call runs after it. */
export type FailoverPolicy = (input: FailoverInput) => FailoverAction;

/**
 * Retries a `rate_limit`, `server`, `network` or `timeout` failure on the same link up to the
 * retry count, goes to the next link on any other failure, and stops at an `aborted` call or a
 * malformed request unless `onInvalid` is `next`. A provider wait above `retry.maxMs` ends the link.
 */
export const defaultFailover: FailoverPolicy = ({ err, attempt, limits, retry, backoffMs }) => {
  if (err.kind === 'invalid_request' && limits.onInvalid === 'next') return { action: 'next' };
  if (!failsOver(err.kind)) return { action: 'stop' };
  const retries = limits.attempts ?? retry.attempts;
  if (retriesSame(err.kind) && attempt <= retries) {
    if (err.retryAfterMs !== undefined && err.retryAfterMs > retry.maxMs) return { action: 'next' };
    return { action: 'retry', waitMs: backoffMs(attempt, err.retryAfterMs) };
  }
  return { action: 'next' };
};

export interface AnswerFacts {
  driver: string;
  profile: string;
  model: string;
}

/** Parses a JSON answer. A code fence around it is removed. Throws `malformed`. */
export function parseJsonAnswer(text: string, facts: AnswerFacts): unknown {
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```\s*$/.exec(text.trim());
  const body = fenced ? (fenced[1] as string) : text;
  try {
    return JSON.parse(body);
  } catch (cause) {
    throw new LlmError({ kind: 'malformed', ...facts }, `The answer is not JSON: ${text.slice(0, 200)}`, { cause });
  }
}

export interface AnswerCheckInput {
  result: ChatResult;
  call: ChatCall;
  facts: AnswerFacts;
}

/**
 * The built-in check of a chat answer, before `accept` of the request. Throws an LlmError for a
 * failed answer, which the failover policy then sees. Gives the parsed answer of a schema request.
 */
export type AnswerCheck = (input: AnswerCheckInput) => { json?: unknown };

/**
 * A refusal and a blank answer fail. A required tool choice with no tool call fails: a driver can
 * send it as `auto` to a model that refuses a forced tool. A schema answer with no tool call must
 * parse as JSON.
 */
export const defaultAnswerCheck: AnswerCheck = ({ result, call, facts }) => {
  if (result.stopReason === 'refusal') throw new LlmError({ ...facts, kind: 'refusal' }, `The model refused the request${result.text ? `: ${result.text.slice(0, 200)}` : ''}.`);
  if (!result.text && result.toolCalls.length === 0) throw new LlmError({ ...facts, kind: 'blank' }, 'The model gave a blank answer.');
  if (call.toolChoice === 'required' && result.toolCalls.length === 0) {
    throw new LlmError({ ...facts, kind: 'rejected' }, 'The request requires a tool call, and the answer has none.');
  }
  return call.schema && result.toolCalls.length === 0 ? { json: parseJsonAnswer(result.text, facts) } : {};
};

export interface ChainWalkInput {
  task: string;
  source: RouteSource;
  /** The links of the resolved chain, in chain order. */
  links: readonly RouteLink[];
  tenant?: string | undefined;
  locale?: string | undefined;
}

/** The links that a call tries, in the order it tries them. `position` of a route counts in this list. */
export type ChainWalk = (input: ChainWalkInput) => RouteLink[];

/** Every link of the chain, in chain order. */
export const defaultChainWalk: ChainWalk = ({ links }) => [...links];

/** The replaceable decisions of `LlmManager`. */
export interface LlmPolicies {
  failover: FailoverPolicy;
  answerCheck: AnswerCheck;
  chainWalk: ChainWalk;
}

export const DEFAULT_LLM_POLICIES: LlmPolicies = { failover: defaultFailover, answerCheck: defaultAnswerCheck, chainWalk: defaultChainWalk };
