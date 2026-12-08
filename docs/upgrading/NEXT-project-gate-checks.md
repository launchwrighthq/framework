# Upgrade note: the project gate runs the layout and contract checks

`lw verify` now runs `lw check` in every project, and `lw contract --check` when the `api` module
is installed. Before, a project ran them only by hand or as its own `ci.gate` steps.

## Changes that can break a project

- A project with a file outside the layout, or a suffixed file of the wrong shape, now fails
  `lw verify` on the step `lw check`. The land command and the `gate` workflow then stay red.
- A project with the `api` module whose contracts are stale now fails `lw verify` on the step
  `lw contract --check`. Run `lw contract` and commit the files it writes.
- The result record of a red gate can name the steps `lw check` and `lw contract --check`.
- A project that already runs one of the two checks in `ci.gate`, with the command `lw check` or
  `lw contract --check`, keeps its own step. The gate does not add the check a second time.

## Check

`lw check` and `lw contract --check` pass, then `lw verify` lists both steps as `ok`.
