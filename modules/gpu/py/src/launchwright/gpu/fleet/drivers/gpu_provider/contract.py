"""The ``GpuProvider`` driver kind.

A provider rents GPU machines. It never opens a database and never logs a key, a host env value
or a response body. Prices are integers in minor units per hour, for example US cents.
"""

from __future__ import annotations

import builtins
import math
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol, runtime_checkable

from launchwright.kernel import Driver
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

GPU_PROVIDER_SPEC_VERSION = "1"

#: Capability: ``logs`` gives the last lines of a machine.
LOGS = "logs"
#: Capability: ``registry_auth`` registers a private registry login with the provider.
REGISTRY_AUTH = "registryAuth"
#: Capability: a machine can destroy itself with a key that the provider puts in it.
SELF_DESTROY = "selfDestroy"
#: Capability: the provider runs an endpoint that scales its own workers (no host agent).
SERVERLESS = "serverless"
#: Capability: each machine gets its own registry pull credential, and
#: ``revoke_credential(label)`` hands it back when the machine ends.
PULL_CREDENTIAL = "pullCredential"

@dataclass(frozen=True)
class HostKeys:
    """The env keys that a provider puts in each of its machines, for the capability
    ``selfDestroy``. ``machine_id`` holds the machine id, ``api_key`` the key scoped to the machine.

    A provider class declares it as the class attribute ``host_keys`` and takes
    ``({"apiKey": key}, transport=...)``. The host watchdog finds its provider by these keys.
    """

    machine_id: str
    api_key: str


EnvPolicy = Literal["trusted", "untrusted"]
"""``trusted``: a host may get the env the fleet gives. ``untrusted``: a host is a stranger's
machine, and the fleet strips every env key except the broker allowlist before ``create``."""

MachineState = Literal["starting", "running", "stopped", "dead", "unknown"]


class Shape(BaseModel):
    """One machine shape, as data. ``max_price_minor`` caps the hourly price of one machine."""

    model_config = ConfigDict(
        extra="forbid", frozen=True, alias_generator=to_camel, populate_by_name=True
    )

    name: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{0,40}$")
    gpus: int = Field(default=1, ge=1, le=16)
    vram_gb: int = Field(ge=1, le=2000)
    gpu_names: tuple[str, ...] = ()
    disk_gb: int = Field(default=50, ge=1, le=10_000)
    max_price_minor: int = Field(ge=0)
    currency: str = Field(default="USD", pattern=r"^[A-Z]{3}$")
    #: The provider order: placement tries each one in turn.
    suppliers: tuple[str, ...] = ()
    #: ``listed``: the suppliers in order. ``price``: the offers of every supplier, cheapest
    #: first; a tie keeps the supplier order.
    order: Literal["listed", "price"] = "listed"
    #: The image digest that a host of this shape runs.
    image: str | None = None
    #: The command of the container. The host agent runs here.
    command: str = "lw-gpu-host"
    cuda_versions: tuple[str, ...] = ()
    min_driver: str | None = None
    min_reliability: float = Field(default=0.98, ge=0, le=1)
    min_inet_down_mbps: int = Field(default=200, ge=0)
    geolocation: tuple[str, ...] = ()
    min_ram_per_gpu_gb: int | None = Field(default=None, ge=1)
    #: Interruptible capacity. Providers that cannot keep a host to its end refuse it.
    spot: bool = False


@dataclass(frozen=True)
class Offer:
    """A machine that a provider can rent now, at ``price_minor`` per hour."""

    provider: str
    offer_id: str
    price_minor: int
    currency: str
    gpu_name: str = ""
    reliability: float | None = None
    detail: Mapping[str, Any] = field(default_factory=dict)
    #: The physical machine and its owner, as the provider names them. A driver gives the same
    #: ``machine`` for one physical machine at each ``offers`` call. None: the provider names
    #: no machine.
    machine: str | None = None
    owner: str | None = None
    #: The memory of one GPU in GiB, as the card is sold: a 24 GB card reports about 24. None:
    #: the provider does not say.
    vram_gb: float | None = None


@dataclass(frozen=True)
class Quote:
    """The cheapest offer of a shape and the count of offers under the cap."""

    provider: str
    shape: str
    price_minor: int
    currency: str
    offers: int


@dataclass(frozen=True)
class Machine:
    """A machine as the provider reports it."""

    id: str
    label: str
    state: MachineState
    provider: str
    price_minor: int | None = None
    currency: str | None = None
    raw_state: str = ""
    age_seconds: float | None = None


@dataclass(frozen=True)
class RegistryAuth:
    """The result of ``registry_auth``: the provider's id of the login, when it keeps one."""

    provider: str
    ref: str | None
    created: bool


@runtime_checkable
class GpuProvider(Driver, Protocol):
    """A GPU provider. Errors are ``LaunchwrightError`` with a ``gpu.provider.*`` code."""

    def env_policy(self) -> EnvPolicy:
        """``trusted`` or ``untrusted``. The fleet strips the env of an untrusted host."""
        ...

    def key_check(self) -> None:
        """Prove that the API key works. Raise ``gpu.provider.key_invalid`` when it does not."""
        ...

    def offers(self, shape: Shape) -> builtins.list[Offer]:
        """Offers at or under the cap of the shape, cheapest first."""
        ...

    def quote(self, shape: Shape) -> Quote | None:
        """The cheapest offer of the shape, or None when no offer is under the cap."""
        ...

    def create(
        self,
        shape: Shape,
        image: str,
        env: Mapping[str, str],
        public_key: str | None,
        *,
        label: str,
        offer: Offer | None = None,
    ) -> Machine:
        """Rent one machine. Without ``offer``, take the cheapest one. ``env`` goes to the host
        as given: the fleet applies the env policy first. ``public_key`` is an SSH key or None."""
        ...

    def status(self, machine_id: str) -> Machine | None:
        """The machine, or None when the provider no longer holds it."""
        ...

    def list(self, label_prefix: str) -> builtins.list[Machine]:
        """Every machine whose label starts with ``label_prefix``."""
        ...

    def destroy(self, machine_id: str) -> None:
        """End a machine. A machine that the provider no longer holds is not an error."""
        ...

    def reap_dead(self, label_prefix: str) -> builtins.list[Machine]:
        """Destroy the machines of ``label_prefix`` that the provider reports dead. Return them."""
        ...

    def logs(self, machine_id: str, tail: int = 100) -> str:
        """The last lines of a machine. Needs the capability ``logs``."""
        ...

    def registry_auth(self) -> RegistryAuth:
        """Register the configured registry login with the provider, or reuse it."""
        ...


@dataclass(frozen=True)
class PullCredential:
    """A registry login for one machine. ``token`` is a secret: the repr leaves it out."""

    user: str
    token: str = field(repr=False)
    server: str
    expires_at: float | None = None

    def login(self) -> str:
        """The docker login arguments: ``-u <user> -p <token> <server>``."""
        return f"-u {self.user} -p {self.token} {self.server}"


class PullCredentials(Protocol):
    """Issues one registry pull credential per machine and revokes it by the machine label.

    The project gives the source, for example short-lived GitHub App installation tokens with
    ``packages: read``. The source keeps what it issued, so a revoke after a restart works.
    """

    #: The registry host, for example ``ghcr.io``. Only an image under it gets a credential.
    server: str

    def issue(self, label: str) -> PullCredential: ...

    def revoke(self, label: str) -> None:
        """Hand back the credential of ``label``. A label with none is not an error."""
        ...


def credential_for(source: PullCredentials | None, image: str, label: str) -> PullCredential | None:
    """A new credential of the machine ``label`` for an image under the server of ``source``."""
    if source is None or not image.startswith(source.server.rstrip("/") + "/"):
        return None
    return source.issue(label)


@runtime_checkable
class CredentialedProvider(GpuProvider, Protocol):
    """A provider with the capability ``pullCredential``."""

    def revoke_credential(self, label: str) -> None: ...


def reap_dead_machines(provider: GpuProvider, label_prefix: str) -> builtins.list[Machine]:
    """Destroy the machines of ``label_prefix`` that ``provider`` lists as dead. Return them."""
    dead = [m for m in provider.list(label_prefix) if m.state == "dead"]
    for machine in dead:
        provider.destroy(machine.id)
    return dead


def price_minor(per_hour: float) -> int:
    """A provider price per hour in major units as minor units, rounded up (never under)."""
    return math.ceil(round(per_hour * 100, 6))


def under_cap(offers: builtins.list[Offer], shape: Shape) -> builtins.list[Offer]:
    """The offers at or under the cap of the shape, cheapest first, then the more reliable."""
    return sorted(
        (
            o
            for o in offers
            if o.price_minor <= shape.max_price_minor and o.currency == shape.currency
        ),
        key=lambda o: (o.price_minor, -(o.reliability or 0.0)),
    )


def quote_of(provider: str, shape: Shape, offers: builtins.list[Offer]) -> Quote | None:
    """The quote of a list of offers that ``under_cap`` sorted."""
    if not offers:
        return None
    best = offers[0]
    return Quote(provider, shape.name, best.price_minor, best.currency, len(offers))
