# Code review of __NAME__

This file guides the review of a diff, such as `/code-review`. Two other checks answer other
questions. A QA pass shows that the running app does it. A spec audit shows that each requirement
is built.

## Severity

- **Important** means wrong behavior, lost data, a leaked secret, a broken public API, or code that
  fails with two replicas. The QA severities `critical` and `high` are Important.
- **Nit** is every other finding that is worth a change. The QA severities `medium` and `low` are
  nits. Report at most five.

## Evidence

- Each finding names a file and a line, and the input that triggers it.
- `CONFIRMED` means reproduced: a failing test, a command output or a row of a QA ledger.
- `SUSPECTED` means read from the code and not reproduced.
- A claim about a visible page is `SUSPECTED` until a QA row shows it. Name the row that would show
  it.
- Report nothing on generated files, or on anything that `lw check` or `lw verify` checks.

## Product checks

<!-- Add one line for each check that every review of this product must do. -->
