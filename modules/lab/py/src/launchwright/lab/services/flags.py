"""The flags of ``lw-lab run`` and their form in ``run.json``."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class RunFlags:
    """``concurrency`` is the sweep of a model run: each variant runs every case at each level."""

    dry_run: bool = False
    allow_network: bool = False
    rent: bool = False
    max_usd: float | None = None
    concurrency: tuple[int, ...] = (1,)
    baseline: str | None = None

    def record(self) -> dict[str, Any]:
        """The ``flags`` object of ``run.json``: only the flags that change the run."""
        out: dict[str, Any] = {}
        if self.allow_network:
            out["allowNetwork"] = True
        if self.rent:
            out["rent"] = True
        if self.max_usd is not None:
            out["maxUsd"] = self.max_usd
        if self.concurrency != (1,):
            out["concurrency"] = list(self.concurrency)
        if self.baseline is not None:
            out["baseline"] = self.baseline
        return out
