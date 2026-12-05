// The container wiring of the llm service that needs no database. `llmProvider` of
// `@launchwrighthq/llm/store` uses it and adds the tables, the secrets store and the cap.
import { existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { BootError, CLOCK, CONFIG, type Container, LOGGER } from '@launchwrighthq/kernel';
import type { LlmConfig } from './config.mts';
import { type LlmDeps, LlmManager } from './services/manager.mts';
import { defaultAnswerCheck, defaultChainWalk, defaultFailover } from './services/policies.mts';
import { PromptLibrary } from './services/prompts.mts';
import { LLM_ANSWER_CHECK, LLM_CHAIN_WALK, LLM_FAILOVER } from './tokens.mts';

function promptDir(cfg: LlmConfig): string | undefined {
  const dir = cfg.prompts.dir;
  return dir === undefined ? undefined : isAbsolute(dir) ? dir : resolve(dir);
}

/**
 * The service over config section `llm`, with the logger, the clock, the env file and the prompt
 * folder of `c`, and the policies bound to `LLM_FAILOVER`, `LLM_ANSWER_CHECK` and `LLM_CHAIN_WALK`
 * (each default when unbound). `deps` adds the rest, such as `ledger`, `keys` or `prices`, and wins
 * over these.
 */
export function llmManagerOf(c: Container, deps: LlmDeps = {}): LlmManager {
  const cfg = c.get(CONFIG).section<LlmConfig>('llm');
  const clock = c.get(CLOCK);
  const dir = promptDir(cfg);
  return new LlmManager(cfg, {
    ...(dir ? { prompts: new PromptLibrary(dir) } : {}),
    log: c.get(LOGGER).child({ module: 'llm' }),
    now: () => clock.now(),
    sleep: (ms) => clock.sleep(ms),
    clock,
    envFile: c.get(CONFIG).envFile,
    policies: { failover: c.getOr(LLM_FAILOVER, defaultFailover), answerCheck: c.getOr(LLM_ANSWER_CHECK, defaultAnswerCheck), chainWalk: c.getOr(LLM_CHAIN_WALK, defaultChainWalk) },
    ...deps,
  });
}

/** The boot check of `llm`: the prompt folder exists, and `llm.checkDrivers()` passes. */
export function checkLlm(c: Container, llm: LlmManager): void {
  const cfg = c.get(CONFIG).section<LlmConfig>('llm');
  const dir = promptDir(cfg);
  if (dir && !existsSync(dir)) {
    const envFile = c.get(CONFIG).envFile;
    throw new BootError('llm.config', `Boot failed in module "llm": key "llm.prompts.dir" names folder "${cfg.prompts.dir}", which does not exist. Check ${envFile}.`, {
      context: { module: 'llm', key: 'llm.prompts.dir', envFile },
    });
  }
  llm.checkDrivers();
}
