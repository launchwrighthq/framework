"""Optional peer modules: import one when it is installed."""

from __future__ import annotations

import importlib
from types import ModuleType

from ..errors import LaunchwrightError


def optional_import(name: str, module: str | None = None) -> ModuleType | None:
    """The module ``module`` of the peer ``name``, or None when the peer is not installed.

    ``module`` defaults to ``name``. Only a missing ``name`` (or a parent package of it) gives
    None. A missing module inside the peer, or a missing dependency of the peer, raises
    ``kernel.peer.load`` with the cause, as ``optionalPeer`` on the TS side.
    """
    target = module or name
    try:
        return importlib.import_module(target)
    except ModuleNotFoundError as e:
        if _is_peer(e.name, name):
            return None
        raise LaunchwrightError(
            "kernel.peer.load",
            f"could not load {target} of the peer {name}: {e}",
            context={"name": name, "module": target, "missing": e.name},
        ) from e


def _is_peer(missing: str | None, name: str) -> bool:
    return missing is not None and (missing == name or name.startswith(f"{missing}."))
