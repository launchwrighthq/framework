"""The ``fake`` host join: keys from a counter, for tests and local runs."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from launchwright.kernel import BaseDriver
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from .contract import HOST_JOIN_SPEC_VERSION, JoinKey, join_error


class FakeJoinConfig(BaseModel):
    """``fail``: each ``key`` call raises ``gpu.join.failed``."""

    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    login_server: str = "https://join.example.test"
    key_prefix: str = Field(default="fake-join-key-", min_length=1)
    fail: bool = False


class FakeHostJoin(BaseDriver):
    """``labels`` lists the label of each ``key`` call, failed ones too."""

    def __init__(self, cfg: Mapping[str, Any] | None = None) -> None:
        self.cfg = FakeJoinConfig.model_validate(dict(cfg or {}))
        super().__init__("fake", HOST_JOIN_SPEC_VERSION, ())
        self.labels: list[str] = []

    def key(self, label: str) -> JoinKey | None:
        self.labels.append(label)
        if self.cfg.fail:
            raise join_error("the fake host join fails each key call", driver=self.name)
        return JoinKey(f"{self.cfg.key_prefix}{len(self.labels)}", self.cfg.login_server)
