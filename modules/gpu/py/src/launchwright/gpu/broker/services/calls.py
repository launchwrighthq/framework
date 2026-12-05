"""Typed broker calls: object references, the call request, its digest and its storage keys.

A typed call is a job of the shared job table whose payload is a ``CallPayload``. The digest is
the sha256 of the service, its version, the input sha256 values in order and the canonical
params, so one digest names one result. A call without ``digest`` in its payload stays untyped.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from launchwright.kernel import LaunchwrightError
from launchwright.queue import LaneRoutes
from pydantic import BaseModel, ConfigDict, Field, field_validator

SHA256 = r"^[0-9a-f]{64}$"
#: A service is a job kind of the shared job table.
SERVICE = r"^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$"
_KEY = re.compile(r"^[A-Za-z0-9._/=-]{1,500}$")
#: A host may write the slots ``out/0`` to ``out/7`` of a call.
OUTPUT_SLOTS = 8


def checked_key(value: str) -> str:
    """A relative object key with a safe character set and no empty, ``.`` or ``..`` segment."""
    if not _KEY.fullmatch(value) or any(part in {"", ".", ".."} for part in value.split("/")):
        raise ValueError("invalid object key")
    return value


class ObjectRef(BaseModel):
    """One object in storage, named by key and pinned by sha256 and size."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    key: str
    sha256: str = Field(pattern=SHA256)
    size: int = Field(ge=0)

    @field_validator("key")
    @classmethod
    def _key(cls, value: str) -> str:
        return checked_key(value)


def canonical(params: dict[str, Any]) -> str:
    """The params as sorted JSON. Raise ``gpu.call.input_invalid`` for a non-JSON value."""
    try:
        return json.dumps(
            params, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False
        )
    except (TypeError, ValueError) as error:
        raise LaunchwrightError(
            "gpu.call.input_invalid", "the call params are not a JSON object"
        ) from error


def call_digest(service: str, version: str, inputs: list[str], params: dict[str, Any]) -> str:
    """sha256 over the service, its version, the input sha256 values in order and the params."""
    body = json.dumps(
        {"service": service, "version": version, "inputs": inputs, "params": canonical(params)},
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(body.encode()).hexdigest()


class CallRequest(BaseModel):
    """What a caller asks a GPU host for. A new ``version`` gives a new digest, so a model change
    never reuses an old output."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    service: str = Field(pattern=SERVICE)
    version: str = Field(default="1", pattern=r"^[A-Za-z0-9._-]{1,64}$")
    inputs: tuple[ObjectRef, ...] = ()
    params: dict[str, Any] = Field(default_factory=dict)

    @property
    def digest(self) -> str:
        sha256s = [ref.sha256 for ref in self.inputs]
        return call_digest(self.service, self.version, sha256s, self.params)


class CallPayload(BaseModel):
    """The job payload of a typed call."""

    model_config = ConfigDict(extra="forbid")

    digest: str = Field(pattern=SHA256)
    version: str
    inputs: list[ObjectRef] = Field(default_factory=list)
    params: dict[str, Any] = Field(default_factory=dict)


def version_routes(
    kinds: Sequence[str], states: Sequence[Mapping[str, Any]] | None
) -> LaneRoutes | None:
    """The claim filter of a host from its last ``services`` report: a kind with a reported
    version takes only the calls whose ``payload.version`` reads it, so an untyped job of that
    kind stays queued. A kind with no version takes every job. None when no kind has one."""
    versions = {
        str(s["name"]): str(s["version"]) for s in states or () if s.get("version") is not None
    }
    rules = tuple((kind, "version", versions[kind], True) for kind in kinds if kind in versions)
    if not rules:
        return None
    return LaneRoutes(plain=tuple(k for k in kinds if k not in versions), rules=rules)


class CallOutcome(BaseModel):
    """The job result of a typed call that ended with ``done``."""

    digest: str
    outputs: list[ObjectRef]


class CallRecord(BaseModel):
    """What the broker keeps of a claimed typed call: its digest and its job kind."""

    model_config = ConfigDict(extra="forbid")

    digest: str = Field(pattern=SHA256)
    service: str = Field(pattern=SERVICE)


@dataclass(frozen=True)
class CallKeys:
    """The storage keys of typed calls under ``prefix``. The broker writes the record; a host
    gets PUT URLs for the output slots only."""

    prefix: str = "calls"

    def folder(self, service: str, call_id: str) -> str:
        return f"{self.prefix}/{service}/{call_id}"

    def record(self, call_id: str) -> str:
        """The record of a claimed call. Its key holds no service, so ``done`` finds it by the
        call id alone. A service has a dot, so ``records`` is never a service folder."""
        return f"{self.prefix}/records/{call_id}.json"

    def slots(self, service: str, call_id: str) -> list[str]:
        return [f"{self.folder(service, call_id)}/out/{n}" for n in range(OUTPUT_SLOTS)]

    def manifest(self, service: str, digest: str) -> str:
        """The reuse manifest of a digest: the verified outputs of one call."""
        return f"{self.prefix}/{service}/digest/{digest}.json"
