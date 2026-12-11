"""The ``fake`` host join: keys from a counter, for tests and local runs."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from launchwright.kernel import BaseDriver
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from .contract import HOST_JOIN_SPEC_VERSION, JoinKey, join_error


class FakeJoinConfig(BaseModel):
    """``fail``: each ``key`` call raises ``gpu.join.failed``. ``fail_remove``: each ``remove``
    and ``discard`` call raises it."""

    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    login_server: str = "https://join.example.test"
    key_prefix: str = Field(default="fake-join-key-", min_length=1)
    fail: bool = False
    fail_remove: bool = False


class FakeHostJoin(BaseDriver):
    """``labels`` lists the label of each ``key`` call, failed ones too. ``discarded`` lists the
    key id of each ``discard`` call, and ``removed`` the label of each ``remove`` call."""

    def __init__(self, cfg: Mapping[str, Any] | None = None) -> None:
        self.cfg = FakeJoinConfig.model_validate(dict(cfg or {}))
        super().__init__("fake", HOST_JOIN_SPEC_VERSION, ())
        self.labels: list[str] = []
        self.discarded: list[str | None] = []
        self.removed: list[str] = []

    def key(self, label: str) -> JoinKey | None:
        self.labels.append(label)
        if self.cfg.fail:
            raise join_error("the fake host join fails each key call", driver=self.name)
        n = len(self.labels)
        return JoinKey(f"{self.cfg.key_prefix}{n}", self.cfg.login_server, f"fake-key-id-{n}")

    def discard(self, key: JoinKey) -> None:
        self.discarded.append(key.id)
        self._fail_remove()

    def remove(self, label: str) -> None:
        self.removed.append(label)
        self._fail_remove()

    def _fail_remove(self) -> None:
        if self.cfg.fail_remove:
            raise join_error(
                "the fake host join fails each remove and discard call", driver=self.name
            )
