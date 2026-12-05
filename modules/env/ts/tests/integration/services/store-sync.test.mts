// The --out file of lw env slice against the read guard of agent-harness, run as a hook process.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOCAL, project, run } from '../../support/env-project.mts';

/** The read guard of the pinned agent-harness dev dependency, run as a hook process. */
const READ_GUARD = join(import.meta.dirname, '..', '..', '..', 'node_modules', 'agent-harness', 'hooks', 'bash-read-guard.py');

describe('lw env slice', () => {
  it('writes --out only to a file that the harness read guard refuses to read', async () => {
    const dir = project({ '.env.local': LOCAL });
    expect((await run(['slice', 'api', '--out', '.env.api'], dir)).code).toBe(0);
    const payload = { hook_event_name: 'PreToolUse', cwd: dir, tool_name: 'Bash', tool_input: { command: `cat ${join(dir, '.env.api')}` } };
    const guard = spawnSync('python3', [READ_GUARD, 'PreToolUse'], { input: JSON.stringify(payload), encoding: 'utf8' });
    expect(guard.status).toBe(0);
    expect(JSON.parse(guard.stdout).hookSpecificOutput.permissionDecision).toBe('deny');
  });
});
