"""The host capabilities that a test declares with ``@pytest.mark.needs(...)``.

The TS twin is ``services/capabilities.mts``: the same probe names, codes and messages. ``lw test``
probes each declared name once before the run and gives the present names in
``LW_TEST_CAPABILITIES``. The plugin probes only the other names, at collection.
"""

from __future__ import annotations

import os
import re
import shutil
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path

from launchwright.kernel import LaunchwrightError

Probe = Callable[[], str | None]
"""Gives None when the host has the capability, else the reason that it is missing."""

ENV = "LW_TEST_CAPABILITIES"
CGROUP_ROOT = Path("/sys/fs/cgroup")
OWN_CGROUP = re.compile(r"^0::(.*)$", re.MULTILINE)


def binary_probe(name: str) -> Probe:
    """A probe that finds the executable ``name`` on ``PATH``."""
    return lambda: None if shutil.which(name) else f"no {name} on PATH"


def cgroup2_delegated() -> str | None:
    """cgroup v2 at ``/sys/fs/cgroup``, and the cgroup of this process and its
    ``cgroup.subtree_control`` are writable: systemd delegated the cgroup to the user."""
    if not (CGROUP_ROOT / "cgroup.controllers").is_file():
        return f"no cgroup v2 at {CGROUP_ROOT}"
    try:
        found = OWN_CGROUP.search(Path("/proc/self/cgroup").read_text())
    except OSError as error:
        return f"cannot read /proc/self/cgroup: {error}"
    if found is None:
        return "/proc/self/cgroup names no cgroup v2 path"
    own = CGROUP_ROOT / found.group(1).lstrip("/")
    for path in (own, own / "cgroup.subtree_control"):
        if not os.access(path, os.W_OK):
            return f"{path} is not writable, so the cgroup is not delegated"
    return None


PROBES: dict[str, Probe] = {
    "nft": binary_probe("nft"),
    "ip": binary_probe("ip"),
    "cgroup2-delegated": cgroup2_delegated,
}
"""The probe registry. The TS registry has the same names."""


def fake_probe(reason: str | None = None) -> Probe:
    """A probe for tests: None says present, a text is the reason that the capability is missing."""
    return lambda: reason


def present_from_env(env: Mapping[str, str]) -> frozenset[str]:
    """The names in ``LW_TEST_CAPABILITIES``: ``lw test`` found them present."""
    return frozenset(n.strip() for n in env.get(ENV, "").split(",") if n.strip())


@dataclass(frozen=True)
class CapabilityCheck:
    present: tuple[str, ...]
    """The declared names that the host has, sorted."""
    error: LaunchwrightError | None
    """``testing.capability.unknown`` or ``testing.capability.missing`` with the tests."""


def _tests_of(declared: Mapping[str, Iterable[str]], name: str) -> str:
    return ", ".join(test for test, names in declared.items() if name in names)


def check_capabilities(
    declared: Mapping[str, Iterable[str]],
    probes: Mapping[str, Probe] = PROBES,
    known: frozenset[str] = frozenset(),
) -> CapabilityCheck:
    """Probe each name of ``declared`` (test to names) once. A name in ``known`` counts as present.

    A name with no probe is ``testing.capability.unknown``; a probe that gives a reason is
    ``testing.capability.missing``. Both errors name each test. A missing capability never skips.
    """
    lists = {test: tuple(names) for test, names in declared.items()}
    names = sorted({n for found in lists.values() for n in found})
    unknown = [n for n in names if n not in known and n not in probes]
    if unknown:
        lines = "; ".join(f"{n} (needed by {_tests_of(lists, n)})" for n in unknown)
        return CapabilityCheck(
            (),
            LaunchwrightError(
                "testing.capability.unknown",
                f"No probe for the capability {lines}. Use one of {', '.join(sorted(probes))}.",
                context={"capabilities": unknown},
            ),
        )
    present: list[str] = []
    missing: list[str] = []
    for name in names:
        reason = None if name in known else probes[name]()
        if reason is None:
            present.append(name)
        else:
            missing.append(f"{name}: {reason} (needed by {_tests_of(lists, name)})")
    if not missing:
        return CapabilityCheck(tuple(present), None)
    return CapabilityCheck(
        tuple(present),
        LaunchwrightError(
            "testing.capability.missing",
            f"The test host lacks a capability that a test needs. {'; '.join(missing)}. Run "
            "these tests on a host that has it; a test never skips.",
            context={"capabilities": missing},
        ),
    )
