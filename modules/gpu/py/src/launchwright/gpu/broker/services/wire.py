"""The broker wire: request and reply bodies of the ``/v1`` routes. The host agent uses them."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from .calls import OUTPUT_SLOTS, SHA256, ObjectRef

_CONFIG = ConfigDict(extra="forbid")
#: A content-hash half of a ``gpu-image`` tag, or ``dev``.
HALF = r"^(dev|[0-9a-f]{12})$"


class CodeReport(BaseModel):
    """The running code of a host: ``running_code()`` of ``gpu-image``."""

    model_config = _CONFIG

    target: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{0,62}$")
    base: str = Field(pattern=HALF)
    code: str = Field(pattern=HALF)
    release: str = Field(pattern=r"^(dev|[1-9][0-9]{0,8}-[0-9a-f]{7})$")


#: The header of a register and a beat with the version of an agent that takes service settings.
#: A header, because a broker of an older version refuses a beat body with an unknown field.
AGENT_VERSION_HEADER = "x-lw-agent-version"
#: The most copies of one service on one host.
MAX_COPIES = 16
#: The most services that one register or beat body reports.
MAX_SERVICES = 64
#: A service version (``ServiceSpec.version`` of the agent).
SERVICE_VERSION = r"^[A-Za-z0-9._-]{1,64}$"


class ServiceBeat(BaseModel):
    """The state of one service of a host. ``failed``: a replica passed ``maxRestarts``.
    ``waiting``: a replica waits for its restart. ``starting``: a replica is not ready yet."""

    model_config = _CONFIG

    name: str = Field(min_length=1, max_length=200)
    state: Literal["starting", "ready", "waiting", "failed"]
    #: Replicas past their readiness probe.
    ready: int = Field(ge=0, le=MAX_COPIES)
    #: Replicas alive.
    live: int = Field(ge=0, le=MAX_COPIES)
    restarts: int = Field(ge=0, le=1_000_000)
    version: str | None = Field(default=None, pattern=SERVICE_VERSION)


def service_fields(services: list[ServiceBeat] | None) -> dict[str, object]:
    """The host row field of a service report. No report keeps the stored value."""
    if services is None:
        return {}
    return {"service_states": [s.model_dump() for s in services]}


class RegisterBody(BaseModel):
    model_config = _CONFIG

    agent_version: str = Field(default="", max_length=64)
    gpus: list[str] = Field(default_factory=list, max_length=16)
    code: CodeReport | None = None
    services: list[ServiceBeat] | None = Field(default=None, max_length=MAX_SERVICES)


class RegisterReply(BaseModel):
    host_id: str
    services: list[str]
    lease_ms: int
    beat_seconds: float


class BeatBody(BaseModel):
    """``vram_total_mb`` and ``vram_free_mb``: the VRAM of every GPU of the host, in MiB. A beat
    without a reading, or without ``services``, leaves the stored values as they are."""

    model_config = _CONFIG

    busy: int = Field(default=0, ge=0, le=10_000)
    code: CodeReport | None = None
    vram_total_mb: int | None = Field(default=None, ge=0, le=100_000_000)
    vram_free_mb: int | None = Field(default=None, ge=0, le=100_000_000)
    services: list[ServiceBeat] | None = Field(default=None, max_length=MAX_SERVICES)


class ServiceTuning(BaseModel):
    """The live settings of one service. None keeps the value of the agent file."""

    copies: int | None = None
    ready_seconds: float | None = None
    stall_seconds: float | None = None


class BeatReply(BaseModel):
    """``drain``: finish the calls in hand and take no new one. ``code``: the code half that
    the pool names, when the host runs another code on the same base; the host takes its
    overlay. ``services``: the live settings by service name. A service that it leaves out takes
    the values of the agent file. None: a broker that knows no service settings."""

    drain: bool
    code: str | None = None
    services: dict[str, ServiceTuning] | None = None


class ClaimBody(BaseModel):
    model_config = _CONFIG

    services: list[str] | None = None
    limit: int = Field(default=1, ge=1, le=64)


class InputUrl(BaseModel):
    """One input of a typed call and its presigned GET. The host checks size and sha256."""

    key: str
    sha256: str
    size: int
    url: str


class OutputSlot(BaseModel):
    """One output slot of a typed call and its presigned PUT."""

    key: str
    url: str


class Call(BaseModel):
    """A claimed call. ``payload`` is the job payload. A typed call also has ``digest``,
    ``params``, its ``inputs`` and its ``outputs`` slots; the URLs live ``urls_seconds``."""

    id: str
    service: str
    payload: dict[str, Any]
    attempts: int
    lease_ms: int
    digest: str | None = None
    params: dict[str, Any] = Field(default_factory=dict)
    inputs: list[InputUrl] = Field(default_factory=list)
    outputs: list[OutputSlot] = Field(default_factory=list)
    urls_seconds: int | None = None


class ClaimReply(BaseModel):
    calls: list[Call]


class DoneBody(BaseModel):
    """``outputs``: the objects that a typed call wrote to its slots. The broker checks the size
    and the sha256 of each one before the call is done."""

    model_config = _CONFIG

    service: str = Field(min_length=1, max_length=200)
    seconds: float = Field(default=0.0, ge=0, le=7 * 86_400)
    outputs: list[ObjectRef] = Field(default_factory=list, max_length=OUTPUT_SLOTS)


class FailBody(BaseModel):
    model_config = _CONFIG

    error: str = Field(max_length=2_000)
    retry: bool = True


class WeightBody(BaseModel):
    model_config = _CONFIG

    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")


class WeightReply(BaseModel):
    """A presigned GET of one weight blob. ``signature`` covers ``sha256``, ``expires_at`` and
    ``url`` (see ``signing.py``); it is None when the broker has no signing key."""

    url: str
    expires_in: int
    sha256: str | None = None
    #: Unix seconds.
    expires_at: int | None = None
    signature: str | None = None


class OverlayReply(BaseModel):
    """A presigned GET of the overlay of the target code of a host, with the fields of its
    ``target.json`` pointer. The host checks the size and the sha256 of the bytes."""

    url: str
    expires_in: int
    #: Unix seconds.
    expires_at: int
    target: str
    base: str
    code: str
    key: str
    sha256: str
    size: int
    bytecode: bool
    cache_tag: str | None = None


class WeightUploadBody(BaseModel):
    """Ask for the upload URLs of one verified blob. ``upload_id`` asks again for fresh part
    URLs of a multipart upload that the broker started."""

    model_config = _CONFIG

    sha256: str = Field(pattern=SHA256)
    size: int = Field(ge=1, le=1 << 44)
    upload_id: str | None = Field(default=None, min_length=1, max_length=1024)


class WeightUploadReply(BaseModel):
    """One PUT (``url`` with ``headers``) or the part URLs of a multipart upload (``parts``,
    each ``part_bytes`` long except the last). A URL is a credential: never log it."""

    sha256: str
    expires_in: int
    url: str | None = None
    headers: dict[str, str] = Field(default_factory=dict)
    parts: list[str] = Field(default_factory=list)
    part_bytes: int | None = None
    upload_id: str | None = None


class WeightCommitBody(BaseModel):
    model_config = _CONFIG

    sha256: str = Field(pattern=SHA256)
    size: int = Field(ge=1, le=1 << 44)
    upload_id: str | None = Field(default=None, min_length=1, max_length=1024)


class WeightAbortBody(BaseModel):
    """Drop a multipart upload that the host cannot finish, so its parts leave the store."""

    model_config = _CONFIG

    sha256: str = Field(pattern=SHA256)
    upload_id: str = Field(min_length=1, max_length=1024)


class WeightCommitReply(BaseModel):
    sha256: str
    stored: bool


class Ack(BaseModel):
    ok: bool = True
