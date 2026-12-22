"""The queue affinity of a job that belongs to a group."""

from __future__ import annotations

GROUP_PREFIX = "gpu.group:"


def group_affinity(name: str) -> str:
    """The affinity that only the machines of group ``name`` claim."""
    return f"{GROUP_PREFIX}{name}"


def affinity_group(affinity: str | None) -> str | None:
    """The group that ``affinity`` names, or None for an affinity of another kind."""
    if affinity is None or not affinity.startswith(GROUP_PREFIX):
        return None
    return affinity.removeprefix(GROUP_PREFIX) or None
