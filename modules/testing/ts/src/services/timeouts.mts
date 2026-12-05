/**
 * The hang timeouts of the runner presets in seconds. They find a hung test and never
 * fail a slow one. No test, file or project sets a timeout. The Python plugin keeps
 * `TIMEOUT_SECONDS` equal to `pytest.test`, and the rule file shows each value.
 */
export const TIMEOUTS = {
  vitest: { test: 60, hook: 120 },
  pytest: { test: 300 },
  playwright: { test: 60, expect: 10 },
} as const;
