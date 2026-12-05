import { describe, expect, it } from 'vitest';
import { commandText, denyReason, replacement } from '../../../../assets/hooks/test-runner-guard.mjs';

describe('replacement', () => {
  it.each([
    ['uv run pytest modules/queue', 'uv run pytest', 'lw test queue'],
    ['npx vitest run x', 'npx vitest', 'lw test x'],
    ['pnpm vitest', 'pnpm vitest', 'lw test'],
    ['vitest run --reporter=dot modules/queue/ts/tests/unit/lease.test.mts', 'vitest', 'lw test modules/queue/ts/tests/unit/lease.test.mts'],
    ['python3 -m pytest -q -k lease modules/queue/py/tests/unit/test_lease.py::test_x', 'python3 -m pytest', 'lw test modules/queue/py/tests/unit/test_lease.py'],
    ['CI=1 timeout 60 pnpm exec vitest --project queue:node', 'pnpm exec vitest', 'lw test'],
    ['cd modules/queue && uv run --package launchwright-queue pytest tests/', 'uv run pytest', 'lw test tests/'],
    ["bash -c 'pytest modules/cache/ -x'", 'pytest', 'lw test cache'],
    ['node_modules/.bin/vitest run modules/cache modules/db', 'vitest', 'lw test cache db'],
  ])('maps %s to the lw test command for the same paths', (command, runner, suggestion) => {
    expect(replacement(command)).toEqual({ runner, suggestion });
  });

  it.each([
    ['pnpm -F @launchwrighthq/cache exec vitest run', 'pnpm exec vitest', 'lw test'],
    ['uv run --directory modules/queue/py pytest tests/unit', 'uv run pytest', 'lw test tests/unit'],
    ['uv --directory modules/queue/py run pytest', 'uv run pytest', 'lw test'],
    ['yarn --cwd modules/queue/ts vitest', 'yarn vitest', 'lw test'],
    ['timeout -s KILL 60 vitest run', 'vitest', 'lw test'],
    ['git ls-files | xargs -n 1 pytest', 'pytest', 'lw test'],
    ['{ pytest modules/db; }', 'pytest', 'lw test db'],
    ['if true; then pytest; fi', 'pytest', 'lw test'],
    ['for f in a b; do vitest run $f; done', 'vitest', 'lw test $f'],
  ])('maps the wrapped form %s to the lw test command', (command, runner, suggestion) => {
    expect(replacement(command)).toEqual({ runner, suggestion });
  });

  it.each([
    ['lw test queue'],
    ['pnpm lw-test queue'],
    ['grep -rn vitest modules'],
    ['pnpm add -D vitest'],
    ['cat vitest.config.mts'],
    ['echo pytest'],
    ['uv run ruff check modules'],
    ['command -v pytest'],
    ["git commit -F - <<'EOF'\nfix(queue): renew the lease\n\nuv run pytest modules/queue failed before the fix.\nEOF"],
    ["cat > notes <<'EOF'\npytest is slow\nEOF"],
    ['cat <<-"END"\n\tnpx vitest run\n\tEND\necho done'],
  ])('lets the command %s through', (command) => {
    expect(replacement(command)).toBeNull();
  });

  it('finds a runner after the heredoc closes', () => {
    expect(replacement("cat > notes <<'EOF'\npytest is slow\nEOF\npytest x")).toEqual({ runner: 'pytest', suggestion: 'lw test x' });
    expect(replacement("cat <<A <<'B'\nvitest\nA\npytest\nB\nuv run pytest modules/db")).toEqual({ runner: 'uv run pytest', suggestion: 'lw test db' });
  });
});

describe('denyReason', () => {
  it('names the lw test command and the command of this repository', () => {
    const found = { runner: 'uv run pytest', suggestion: 'lw test queue' };
    expect(denyReason(found, 'lw test')).toBe(
      '`uv run pytest` runs tests without the tiers, guards, worker count and run record of lw test. Run `lw test queue` instead. ' +
        'The rule file .claude/rules/lw/testing.md says how tests run.',
    );
    expect(denyReason(found, 'pnpm lw-test')).toContain('Run `lw test queue` instead. This repository runs lw test as `pnpm lw-test`: `pnpm lw-test queue`.');
  });
});

describe('commandText', () => {
  it('reads the command of a Claude Code payload and of a Codex argument list', () => {
    expect(commandText({ command: 'pytest x' })).toBe('pytest x');
    expect(commandText({ command: ['bash', '-lc', 'pytest x'] })).toBe('pytest x');
    expect(commandText({ command: ['pytest', 'x'] })).toBe('pytest x');
    expect(commandText({})).toBe('');
  });
});
