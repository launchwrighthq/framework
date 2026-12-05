"""Family build scripts and builder stages.

A script family runs ``<script> <venv>`` in its ``fam-<name>`` stage with the functions of
``/build/lw/family.sh``. A builder runs ``<script> <output>`` in its own stage ``bld-<name>`` on an
image pinned by digest, and a family mounts that output read-only at ``/build/uses/<builder>``.
"""

from __future__ import annotations

import json
import shlex
from collections.abc import Sequence
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .recipes import BaseRecipe, Builder, Family

FAMILY_SH = "/build/lw/family.sh"
CONSTRAINTS = "/build/lw/torch-constraints.txt"
USES = "/build/uses"
#: POSIX sh, so a ``RUN`` line of ``/bin/sh`` and a bash script both read it.
FAMILY_FUNCTIONS = r"""# Build functions of a family script, written by launchwright-gpu-image.
lw_venv() {
  python -m venv --system-site-packages "$1" || return 1
  cp /build/lw/torch-constraints.txt "$1/lw-torch-constraints.txt" || return 1
  printf '[install]\nconstraint = %s\n' "$1/lw-torch-constraints.txt" > "$1/pip.conf"
}
lw_pin() {
  case "$2" in
    *[!0-9a-f]*|'') lw_commit=no ;;
    *) if [ "${#2}" -eq 40 ]; then lw_commit=yes; else lw_commit=no; fi ;;
  esac
  if [ "$lw_commit" = no ]; then
    echo "lw_pin: '$2' is not a 40-hex commit; a tag or a branch can move" >&2
    return 2
  fi
  git init -q "$3" \
    && git -C "$3" fetch -q --depth 1 "$1" "$2" \
    && git -C "$3" -c advice.detachedHead=false checkout -q FETCH_HEAD || return 1
  if [ "$(git -C "$3" rev-parse HEAD)" != "$2" ]; then
    echo "lw_pin: $1 gave another commit than $2" >&2
    return 1
  fi
  rm -rf "$3/.git"
}
lw_no_torch() {
  sed -i -E '/^[[:space:]]*(torch|torchvision|torchaudio)[[:space:]]*([<>=!~;@[]|$)/Id' "$1"
}
lw_same_torch() {
  lw_want=$(python -c 'import torch; print(torch.__version__)') || return 1
  lw_got=$("$1/bin/python" -c 'import torch; print(torch.__version__)') || return 1
  if [ "$lw_got" != "$lw_want" ]; then
    echo "lw_same_torch: $1 has torch $lw_got and the base line has $lw_want" >&2
    return 1
  fi
}"""


def _heredoc(target: str, delimiter: str, body: str) -> str:
    return f"COPY <<'{delimiter}' {target}\n{body}\n{delimiter}"


def _copy(source: str, target: str) -> str:
    return f"COPY {json.dumps([source, target])}"


def apt_run(packages: Sequence[str]) -> list[str]:
    """The ``RUN`` line that installs apt packages, or no line for none."""
    if not packages:
        return []
    return [
        "RUN apt-get update \\\n"
        f" && apt-get install --no-install-recommends -y {' '.join(packages)} \\\n"
        " && rm -rf /var/lib/apt/lists/*"
    ]


def render_family_shell(base: BaseRecipe) -> list[str]:
    """The lines of the ``system`` stage that write the family functions and the torch pins."""
    pins = base.torch
    constraints = (
        f"torch=={pins.torch}\ntorchvision=={pins.torchvision}\ntorchaudio=={pins.torchaudio}"
    )
    return [
        _heredoc(FAMILY_SH, "LW_FAMILY", FAMILY_FUNCTIONS),
        _heredoc(CONSTRAINTS, "LW_TORCH", constraints),
    ]


def _run_script(script: str, argument: str) -> str:
    return f"BASH_ENV={FAMILY_SH} bash -e {script} {shlex.quote(argument)}"


def _inputs(script_path: str, files: Sequence[str], folder: str) -> tuple[list[str], str]:
    script = f"{folder}/{script_path.rsplit('/', 1)[-1]}"
    lines = [_copy(script_path, script)]
    lines += [_copy(path, f"{folder}/{path}") for path in files]
    return lines, script


def render_builder(builder: Builder) -> list[str]:
    """The stage ``bld-<name>``: the pinned image, apt, the inputs and the script run."""
    recipe = builder.recipe
    lines = [f"FROM {recipe.image} AS bld-{builder.name}", *apt_run(recipe.apt)]
    lines.append(_heredoc(FAMILY_SH, "LW_FAMILY", FAMILY_FUNCTIONS))
    copies, script = _inputs(builder.script_path, recipe.files, f"/build/builders/{builder.name}")
    lines += copies
    lines.append(
        f"RUN mkdir -p {shlex.quote(recipe.output)} \\\n && {_run_script(script, recipe.output)}"
    )
    return lines


def render_script_family(family: Family, venv: str, builders: Sequence[Builder]) -> list[str]:
    """The stage ``fam-<name>`` of a family with a script. A lock installs before the script."""
    recipe = family.recipe
    if family.script_path is None:
        raise ValueError(f"family {family.name} has no script")
    lines = [f"FROM system AS fam-{family.name}"]
    lock = f"/build/families/{family.name}.txt" if family.lock_path is not None else None
    if lock is not None and family.lock_path is not None:
        lines.append(_copy(family.lock_path, lock))
    copies, script = _inputs(family.script_path, recipe.files, f"/build/families/{family.name}")
    lines += copies
    mounts = "".join(
        f"--mount=type=bind,from=bld-{b.name},source={b.recipe.output},target={USES}/{b.name} "
        for b in builders
    )
    steps = [f". {FAMILY_SH}", f"lw_venv {venv}"]
    if lock is not None:
        steps.append(f"{venv}/bin/pip install --no-cache-dir -r {lock}")
    steps.append(_run_script(script, venv))
    steps.append(f"{venv}/bin/python -c {shlex.quote(recipe.check)}")
    head = f"RUN {mounts}\\\n " if mounts else "RUN "
    lines.append(head + " \\\n && ".join(steps))
    return lines
