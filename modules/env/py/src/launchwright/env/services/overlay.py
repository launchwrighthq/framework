"""The merge of an ``environments.<env>`` overlay over the module sections.

It follows ``mergeOverlay`` of the TS kernel, so both runtimes give one result.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any


def merge_overlay(base: Mapping[str, Any], overlay: Mapping[str, Any]) -> dict[str, Any]:
    """``overlay`` merged over ``base`` in deep. Neither input changes.

    An object merges key by key. Any other value, a list or an ``EnvRef`` included, replaces.
    """
    out = dict(base)
    for key, value in overlay.items():
        current = out.get(key)
        if isinstance(current, Mapping) and isinstance(value, Mapping):
            out[key] = merge_overlay(current, value)
        else:
            out[key] = value
    return out
