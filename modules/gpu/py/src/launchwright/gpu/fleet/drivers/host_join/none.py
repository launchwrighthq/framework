"""The ``none`` host join: a host joins nothing, and its env gets no join key."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from launchwright.kernel import BaseDriver
from pydantic import BaseModel, ConfigDict

from .contract import HOST_JOIN_SPEC_VERSION, JoinKey


class NoneJoinConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")


class NoneHostJoin(BaseDriver):
    def __init__(self, cfg: Mapping[str, Any] | None = None) -> None:
        NoneJoinConfig.model_validate(dict(cfg or {}))
        super().__init__("none", HOST_JOIN_SPEC_VERSION, ())

    def key(self, label: str) -> JoinKey | None:
        return None

    def discard(self, key: JoinKey) -> None:
        return None

    def remove(self, label: str) -> None:
        return None
