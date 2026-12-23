#!/usr/bin/env bash
# The full framework gate: install, typecheck, every TS and Python test through lw test, the TS
# contract suites of each module, ruff, mypy, lint (eslint and the Python test lint), the module
# anatomy check, the harness install check, the consumer type check and the playground gate.
# Exit 0 only when every step passes. lw test starts the test services and gives their env to
# Vitest and pytest.
#
#   tools/repo/gate.sh                         every step
#   tools/repo/gate.sh --only typecheck,lint   some steps, in gate order
#   tools/repo/gate.sh --skip install          every step except some
#   tools/repo/gate.sh --modules <dir>         the contracts step reads <dir>/*/ts/tests/contract
#   tools/repo/gate.sh --only playground -- <runner words>
#                                              the words devbox appends to the runner=vitest
#                                              playground step: --maxWorkers=<n>, the reporters
#                                              and the test files, relative to playground/. The
#                                              step then runs Vitest tests only
#
# Steps: install deps cli typecheck test contracts ruff mypy lint docs module-check harness targets consumer-types examples playground
#
# Parts of the lint and the playground step, which run only when --only names them: lint-playground
# lint-python lint-imports playground-check. .devbox/steps calls each as a step of its own.
#
# A red run prints the result record last on stdout, one entry per failed step:
#   verify: failures {"<step>": {"code": <exit code>, "attributable": <bool>, "failedFiles": [...]}}
# Only the test step names files: the failed test files of lw test, from the repository root.
set -uo pipefail

root=$(git rev-parse --show-toplevel)
steps_all=(install deps cli typecheck test contracts ruff mypy lint docs module-check harness targets consumer-types examples playground)
parts_all=(lint-playground lint-python lint-imports playground-check)
only=""
skip=""
modules_dir="$root/modules"
runner_words=()

while [ "$#" -gt 0 ]; do
  case "$1" in
    --only) only=",$2,"; shift 2 ;;
    --skip) skip=",$2,"; shift 2 ;;
    --modules) modules_dir=$(cd "$2" && pwd); shift 2 ;;
    --) shift; runner_words=("$@"); break ;;
    -h|--help) sed -n '2,25p' "$0"; exit 0 ;;
    *) echo "gate.sh: unknown argument $1" >&2; exit 2 ;;
  esac
done

# The runner words of the playground step (devbox-client README, ".devbox/steps"). lw test takes
# the worker count as LW_TEST_WORKERS and the files as its selection. Vitest refuses a reporter
# file outside the project folder on the command line, so the ledger reporter goes to the lwVitest
# preset as LW_TEST_VITEST_REPORTER.
playground_workers=""
playground_files=()
for word in ${runner_words[@]+"${runner_words[@]}"}; do
  case "$word" in
    --maxWorkers=*) playground_workers=${word#--maxWorkers=} ;;
    --minWorkers=* | --reporter=default) ;;
    # devbox names the reporter relative to the step folder, and the preset loads it elsewhere.
    --reporter=*)
      LW_TEST_VITEST_REPORTER=$(realpath -e -- "${word#--reporter=}") ||
        { echo "gate.sh: the reporter file ${word#--reporter=} does not exist" >&2; exit 2; }
      export LW_TEST_VITEST_REPORTER ;;
    -*) echo "gate.sh: unknown runner word $word" >&2; exit 2 ;;
    *) playground_files+=("$word") ;;
  esac
done
case "$playground_workers" in
  "") ;;
  *[!0-9]* | 0) echo "gate.sh: --maxWorkers=$playground_workers is not a whole number of 1 or more" >&2; exit 2 ;;
esac

for list in "$only" "$skip"; do
  for s in ${list//,/ }; do
    case " ${steps_all[*]} ${parts_all[*]} " in
      *" $s "*) ;;
      *) echo "gate.sh: unknown step $s; steps: ${steps_all[*]} ${parts_all[*]}" >&2; exit 2 ;;
    esac
  done
done

vitest="$root/node_modules/.bin/vitest"
failed=()
entries=()
# The stdout of the test step: its last record line names the failed test files.
test_log=""
trap '[ -z "$test_log" ] || rm -f "$test_log"' EXIT

# The lower of $1 and DEVBOX_WORKERS, or $1 when DEVBOX_WORKERS is unset.
share_of() {
  if [ -n "${DEVBOX_WORKERS:-}" ] && [ "$DEVBOX_WORKERS" -lt "$1" ]; then echo "$DEVBOX_WORKERS"; else echo "$1"; fi
}

# devbox gives each step DEVBOX_WORKERS, its share of the token grant (devbox-client README,
# "Workers"). The grant has no cpuset, so each tool that sizes its threads from the host cores gets
# the share: esbuild (the cli build and vitepress) through GOMAXPROCS, ruff through
# RAYON_NUM_THREADS, lw test of the playground through LW_TEST_WORKERS, and pnpm -r through
# --workspace-concurrency (pnpm default: 4). tsc 6, eslint (--concurrency off) and mypy (-n 0) run
# on one core. The runner sizes --maxWorkers of the playground step from the grant and the memory,
# and that count replaces the cap.
pnpm_cap=()
if [ -n "${DEVBOX_WORKERS:-}" ]; then
  case "$DEVBOX_WORKERS" in
    *[!0-9]* | 0) echo "gate.sh: DEVBOX_WORKERS=$DEVBOX_WORKERS is not a whole number of 1 or more" >&2; exit 2 ;;
  esac
  GOMAXPROCS=$(share_of "${GOMAXPROCS:-$DEVBOX_WORKERS}")
  RAYON_NUM_THREADS=$(share_of "${RAYON_NUM_THREADS:-$DEVBOX_WORKERS}")
  LW_TEST_WORKERS=$(share_of "${LW_TEST_WORKERS:-$DEVBOX_WORKERS}")
  export GOMAXPROCS RAYON_NUM_THREADS LW_TEST_WORKERS
  pnpm_cap=(--workspace-concurrency="$(share_of 4)")
fi
if [ -n "$playground_workers" ]; then export LW_TEST_WORKERS=$playground_workers; fi

run_step() {
  local name=$1
  shift
  if [ -n "$only" ] && [[ "$only" != *",$name,"* ]]; then return 0; fi
  if [[ "$skip" == *",$name,"* ]]; then return 0; fi
  echo "== gate: $name"
  "$@"
  local code=$?
  if [ "$code" -eq 0 ]; then
    echo "== gate: $name passed"
  else
    echo "== gate: $name FAILED" >&2
    failed+=("$name")
    entries+=("\"$name\": $(failure_of "$name" "$code")")
  fi
}

# A part of a step: it runs only when --only names it, because its step runs it too.
run_part() {
  if [[ "$only" == *",$1,"* ]]; then run_step "$@"; fi
}

# The record entry of a failed step. The test step takes the entry that lw test printed, in the
# form that gateResultLine of modules/testing/ts/src/services/gate-result.mts writes. Every other
# step names no file. The playground step runs lw test too, but its paths start at playground/.
failure_of() {
  local name=$1 code=$2 entry=""
  if [ "$name" = test ] && [ -n "$test_log" ]; then
    entry=$(sed -n 's/^verify: failures {"test":\({"code":[0-9]*,"attributable":[a-z]*,"failedFiles":\[.*\]}\)}$/\1/p' "$test_log" | tail -n 1)
  fi
  if [ -n "$entry" ]; then echo "$entry"; else echo "{\"code\": $code, \"attributable\": false, \"failedFiles\": []}"; fi
}

# Chromium for the QA pass of the playground. It needs network the first time.
step_install() {
  (cd "$root" && CI=true pnpm install --frozen-lockfile) && (cd "$root" && uv sync --all-packages --frozen) &&
    (cd "$root" && pnpm --filter @launchwrighthq/qa-adapter exec playwright install chromium)
}

# One range per dependency, the declared imports, then the version check:
# every module, CLI, theme, tools and docs manifest holds the version of the root VERSION.
step_deps() {
  (cd "$root" && node tools/repo/check-deps.mjs && node tools/repo/check-imports.mjs &&
    node --import tsx tools/repo/check-version.mts)
}

# The CLI build of the gate. It skips the build when cli/dist matches the sources, so the steps
# that run the built CLI after it reuse that one build.
step_cli() { "$root/tools/repo/cli-dist.sh" --root "$root"; }

# tsc -b builds each framework package once from the project references of the root tsconfig.json,
# then the playground apps, which are not in the build, check their own types. Each part prints
# its seconds.
step_typecheck() {
  local start=$SECONDS
  (cd "$root" && node_modules/.bin/tsc -b) || return 1
  echo "typecheck: tsc -b took $((SECONDS - start)) s"
  start=$SECONDS
  (cd "$root" && pnpm -r ${pnpm_cap[@]+"${pnpm_cap[@]}"} --filter './playground/apps/*' typecheck) || return 1
  echo "typecheck: the playground apps took $((SECONDS - start)) s"
}

# lw test --all: one plan of every test file, Vitest then pytest, with the test services of the
# integration tier. The repo has no lw binary on the path, so tools/repo/test.mts runs the command.
# --direct starts the runners here: a gate step never starts a second devbox gate.
step_test() {
  test_log=$(mktemp)
  (cd "$root" && node --import tsx tools/repo/test.mts --all --direct) | tee "$test_log"
  return "${PIPESTATUS[0]}"
}

# The TS contract suites of each module on their own, so a broken driver names its module in the
# output. The suites run per language: the CI job contracts-py runs the Python suites,
# and the test step runs both languages. A run that finds no suite fails, so a moved folder shows.
step_contracts() {
  local status=0 dir name found=0
  for dir in "$modules_dir"/*/; do
    [ -d "$dir/ts/tests/contract" ] || continue
    found=$((found + 1))
    name=$(basename "$dir")
    echo "-- contracts: $name"
    # A package folder has no Vitest config, so the lw test preset timeouts are passed here.
    if ! (cd "$dir/ts" && "$vitest" run --root . tests/contract --reporter dot --testTimeout=60000 --hookTimeout=120000); then
      echo "-- contracts: $name FAILED" >&2
      status=1
    fi
  done
  if [ "$found" -eq 0 ]; then
    echo "-- contracts: no module under $modules_dir has ts/tests/contract" >&2
    return 1
  fi
  return "$status"
}

# The Python steps run `uv run --no-sync`. The install step (devbox: its setup) syncs the one .venv,
# and a sync in a step that runs beside others reinstalls a package that another step imports.
step_ruff() { (cd "$root" && uv run --no-sync ruff check modules playground/apps/ai playground/tests); }

step_mypy() {
  (cd "$root" && tools/repo/mypy-all.sh) && (cd "$root/playground/apps/ai" && uv run --no-sync mypy --strict -p playground_ai)
}

# eslint, then the Python AST check of lw test lint over every module: the rules that
# ruff cannot express and the Python direct-time baseline. Then import-linter checks the Python
# module boundaries against the requires of each module.toml.
step_lint() { (cd "$root" && tools/repo/lint.sh) && part_lint_playground && part_lint_python && part_lint_imports; }
part_lint_playground() { (cd "$root" && pnpm exec eslint playground/apps playground/tests); }
part_lint_python() { (cd "$root" && uv run --no-sync python -m launchwright.testing.services.lint --root "$root" --all); }
part_lint_imports() { (cd "$root" && node --import tsx tools/repo/import-contracts.mts); }

# The docs site: the reference matches the generator, the site builds with no dead link, the guide
# pages (every folder of docs/site but reference, node_modules and the dot folders) follow the prose
# rules. The step then prints the stale, uncovered and unmarked guide pages, and they do not fail it.
# A site with no guide folder passes the lint.
step_docs() {
  (cd "$root" && pnpm lw-docs gen --check && pnpm lw-docs build) || return 1
  local dir
  python3 "$root/.claude/agent-harness/bin/ah" lint "$root/docs/site/index.md" || return 1
  for dir in "$root"/docs/site/*/; do
    case "$(basename "$dir")" in reference|node_modules) continue ;; esac
    python3 "$root/.claude/agent-harness/bin/ah" lint "$dir" || return 1
  done
  (cd "$root" && pnpm lw-docs stale)
}

step_module_check() { (cd "$root" && node cli/dist/main.mjs module check); }

# The agent-harness install of the framework root and of the playground: `.agents/harness.toml`
# matches the config, and every installed file matches its lockfile hash (ah check).
step_harness() {
  (cd "$root" && node --import tsx tools/repo/harness.mts check) &&
    (cd "$root/playground" && node "$root/cli/dist/main.mjs" harness check)
}

# The QA pass of the playground (apps/client/tests/integration/qa-pass.test.mts) runs Chromium, records video with
# the ffmpeg of Playwright and measures it with ffprobe and ffmpeg. The gate names a missing tool
# before Vitest starts.
qa_tools() {
  local cache="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}" status=0 tool
  if [ -z "$(find "$cache" -maxdepth 3 -name chrome-headless-shell -type f -print -quit 2>/dev/null)" ]; then
    echo "gate.sh: no Chromium headless shell under $cache. Run: pnpm --filter @launchwrighthq/qa-adapter exec playwright install chromium" >&2
    status=1
  fi
  for tool in ffmpeg ffprobe; do
    if ! command -v "$tool" >/dev/null; then
      echo "gate.sh: $tool is not on PATH. The QA pass measures its videos with it. Install ffmpeg." >&2
      status=1
    fi
  done
  return "$status"
}

# .devbox/config.env and .devbox/steps must hold what lw test targets sync writes from the config and the manifests.
# It also checks the pin of the devbox client in package.json and the VERSION that pnpm install put
# in node_modules/@launchwrighthq/devbox-client.
step_targets() { (cd "$root" && node --import tsx tools/repo/test.mts targets sync --check); }

# Each package as a project installs it: one project per packed package with the compiler flags
# and the @types/node range of tools/fixtures/consumer-types/, and no optional peer.
step_consumer_types() { (cd "$root" && node tools/repo/consumer-types.mjs); }

# The example fixtures: `lw example record <name> --check` of each example of the playground, on
# the showcase seed. The seed takes longer than the hook limit of Vitest, so a test cannot hold it.
# Then the e2e tests of the built examples through lw test, which needs cli/dist: cli-dist.sh
# reuses the build of the cli step, or builds it where devbox carried that step.
example_e2e=(tests/e2e/example-parity.e2e.mts tests/e2e/examples.e2e.mts tests/e2e/media-template.e2e.mts)
step_examples() {
  (cd "$root/playground" && node --import tsx examples/check.mts) &&
    "$root/tools/repo/cli-dist.sh" &&
    (cd "$root/playground" && node "$root/cli/dist/main.mjs" test "${example_e2e[@]}" --tier e2e --direct)
}

# The playground gate: lw check, the test types, then lw test of the playground on the lwVitest
# preset: every synthetic check that runs locally, the guards and the Python tests. It runs from the
# playground root, because the config paths are relative to it. lw test of the framework leaves the
# playground out. With runner words, devbox runs lw check, the types and pytest in steps of their
# own, and this step runs the Vitest tests alone.
step_playground() {
  qa_tools || return 1
  if [ "${#runner_words[@]}" -gt 0 ]; then
    playground_vitest
    return
  fi
  part_playground_check && playground_lw test --all --direct
}

playground_lw() { (cd "$root/playground" && node "$root/cli/dist/main.mjs" "$@"); }

part_playground_check() { playground_lw check && (cd "$root" && node_modules/.bin/tsc --noEmit -p playground/tests); }

# The files that devbox names run as they are, and nothing beside them. With no file, each Vitest
# file of the full plan runs. The runner names a test file by its file name alone, so it also names
# a fixture or a live test that no plan holds. The step leaves such a file out and says so.
playground_vitest() {
  local planned file selection=()
  planned=$(playground_lw test --all --list --direct) || {
    echo "gate.sh: lw test --all --list of the playground failed, so the step cannot pick its files" >&2
    return 1
  }
  planned=$(grep -v '\.py$' <<<"$planned")
  if [ "${#playground_files[@]}" -eq 0 ]; then
    mapfile -t selection <<<"$planned"
  else
    for file in "${playground_files[@]}"; do
      if grep -Fxq -- "$file" <<<"$planned"; then selection+=("$file"); else echo "gate.sh: lw test --all of the playground does not plan $file, so the step leaves it out"; fi
    done
  fi
  if [ "${#selection[@]}" -eq 0 ]; then
    echo "gate.sh: the runner named no test of the playground, so the step runs none"
    return 0
  fi
  playground_lw test "${selection[@]}" --direct
}

run_step install step_install
run_step deps step_deps
run_step cli step_cli
run_step typecheck step_typecheck
run_step test step_test
run_step contracts step_contracts
run_step ruff step_ruff
run_step mypy step_mypy
run_step lint step_lint
run_part lint-playground part_lint_playground
run_part lint-python part_lint_python
run_part lint-imports part_lint_imports
run_step docs step_docs
run_step module-check step_module_check
run_step harness step_harness
run_step targets step_targets
run_step consumer-types step_consumer_types
run_step examples step_examples
run_step playground step_playground
run_part playground-check part_playground_check

if [ "${#failed[@]}" -gt 0 ]; then
  echo "gate: FAILED steps: ${failed[*]}" >&2
  record=$(printf '%s, ' "${entries[@]}")
  echo "verify: failures {${record%, }}"
  exit 1
fi
echo "gate: every step passed"
