// The folder of the agent-harness package that `lw harness sync` installs (agent-harness spec
// 2.9). A published `@launchwrighthq/harness` carries a copy in its own folder
// (`<package>/agent-harness/`). In the framework repo, the package is the pinned dev dependency
// `agent-harness` (`<package>/node_modules/agent-harness/`).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The copy in the published package when it holds `bin/ah`, else the pinned dev dependency. */
export function agentHarnessDir(from: string = import.meta.url): string {
  const published = fileURLToPath(new URL('../../agent-harness/', from));
  return existsSync(join(published, 'bin', 'ah')) ? published : fileURLToPath(new URL('../../node_modules/agent-harness/', from));
}

/** The agent-harness package folder, which holds `bin/ah`. */
export const AGENT_HARNESS_DIR = agentHarnessDir();
