"""Settings section ``gpu`` of launchwright-gpu. Keys take camel or snake case."""

from __future__ import annotations

import base64
import binascii
from typing import Annotated, Any, Literal

from launchwright.gpu_image import REGISTRY_TIMEOUT_SECONDS
from launchwright.kernel import ManagerConfig, SectionModel
from pydantic import ConfigDict, Field, field_validator
from pydantic.alias_generators import to_camel

#: The shortest life of the input and output URLs of a typed call.
CALL_URL_SECONDS = 3600

_CONFIG = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)


class JoinSettings(ManagerConfig, SectionModel):
    """The ``HostJoin`` drivers: ``none``, ``tailscale`` and ``fake``. With ``none``, a host joins
    nothing and its env gets no join key."""

    model_config = _CONFIG

    default: str = "none"


class FleetSettings(ManagerConfig, SectionModel):
    """The ``GpuProvider`` drivers. ``default`` serves a shape that names no supplier."""

    model_config = _CONFIG

    default: str = "fake"
    #: Every host label starts with it, so ``list`` and ``reap_dead`` find only this fleet.
    label_prefix: str = Field(default="lw-", pattern=r"^[a-z0-9][a-z0-9-]{0,30}-$")
    #: The environment name, for example ``prod``. With it, a label is
    #: ``<labelPrefix><environment>-<pool>-<id>``, and the fleet lists, reaps and destroys only
    #: labels of its own environment. Two environments can then share one supplier account.
    #: Without it, ``reap`` destroys only machines whose label is in the host records.
    #: A dev run of ``lw dev`` uses ``dev-<machine>``.
    environment: str | None = Field(
        default=None, pattern=r"^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$"
    )
    #: A machine with an own label and no live host row is an orphan. The fleet destroys it
    #: after it saw it for this long, so a create that is still in flight is never destroyed.
    orphan_grace_seconds: float = Field(default=900.0, ge=0)
    #: The most machines that one placement pass or one ``reap`` destroys. The rest wait for
    #: the next pass, so one bad reading cannot end the whole fleet at once.
    max_destroys: int = Field(default=20, ge=1)

    @property
    def own_prefix(self) -> str:
        """The label prefix of this fleet and environment."""
        return f"{self.label_prefix}{self.environment}-" if self.environment else self.label_prefix

    #: The broker URL that a host dials. Required to rent.
    broker_url: str | None = None
    #: An SSH public key for the hosts, or none.
    public_key: str | None = None
    #: The host join: how a host reaches a broker that has no public address.
    join: JoinSettings = JoinSettings()


class WeightUrlSettings(SectionModel):
    """Presigned weight URLs: blobs at ``<prefix>/sha256/<hex>`` in one storage driver."""

    model_config = _CONFIG

    driver: str | None = None
    prefix: str = "weights"
    expires_seconds: int = Field(default=3600, ge=60, le=604_800)
    #: The base64 32-byte Ed25519 seed that signs each weight URL. A secret. None: unsigned
    #: replies, which ``lw-weights fetch --broker`` refuses.
    signing_key: str | None = Field(default=None, repr=False)
    #: The largest blob in bytes that a host may copy back through the broker. None: no limit.
    upload_max_bytes: int | None = Field(default=None, ge=1)

    @field_validator("signing_key")
    @classmethod
    def _seed(cls, value: str | None) -> str | None:
        if value is None:
            return None
        try:
            raw = base64.b64decode(value, validate=True)
        except (binascii.Error, ValueError) as error:
            raise ValueError("the signing key is not base64") from error
        if len(raw) != 32:
            raise ValueError(f"the signing key has {len(raw)} bytes, not 32")
        return value


class OverlayUrlSettings(SectionModel):
    """Overlay URLs: the store of ``lw-gpu update``, as ``gpu-image.overlay`` names it. The URLs
    live ``weights.expiresSeconds``."""

    model_config = _CONFIG

    driver: str | None = None
    prefix: str = Field(default="gpu-overlays", min_length=1)


class BrokerSettings(SectionModel):
    model_config = _CONFIG

    lease_ms: int = Field(default=60_000, ge=1_000)
    #: The shortest life of the input and output URLs of a typed call. A longer lease wins.
    call_url_seconds: int = Field(default=CALL_URL_SECONDS, ge=60)
    max_claim: int = Field(default=4, ge=1, le=64)
    #: The retry delay of a call that a host failed with ``retry``.
    retry_seconds: float = Field(default=30.0, ge=0)
    weights: WeightUrlSettings = WeightUrlSettings()
    overlay: OverlayUrlSettings = OverlayUrlSettings()


class BudgetSettings(SectionModel):
    model_config = _CONFIG

    #: The daily cap per currency in minor units, for example ``{"USD": 5000}`` for 50 dollars.
    #: ``none`` says that there is no cap, as an empty table does. ``lw dev`` in rent mode asks
    #: for one of the two answers.
    daily: dict[str, int] = {}
    #: The providers of owned machines. Their hosts cost nothing, so a zero price is no gap.
    owned: tuple[str, ...] = ("local-docker",)

    @field_validator("daily", mode="before")
    @classmethod
    def _no_cap(cls, value: Any) -> Any:
        return {} if value == "none" else value


class LimitSettings(SectionModel):
    """The limits of the environment beside ``budget.daily``. A live ``gpu.limit.*`` setting wins
    over each one. A value that is not set takes the built-in one."""

    model_config = _CONFIG

    #: ``run``; ``hold`` rents nothing new; ``stop`` also ends the machines.
    mode: Literal["run", "hold", "stop"] | None = None
    #: The most GPUs at one time. ``none``: no limit, as with no value.
    max_gpus: Annotated[int, Field(ge=0)] | Literal["none"] | None = None
    #: A busy machine gets this long to finish at a limit. Built in: 600.
    grace_seconds: float | None = Field(default=None, ge=0)
    #: The waiting jobs of a group at a limit stay (``wait``, built in) or fail.
    queued: Literal["wait", "fail"] | None = None
    #: The part of a daily limit in percent that sends ``gpu.limit_warning``. Built in: 80.
    warn_percent: int | None = Field(default=None, ge=1, le=100)


class WatchdogSettings(SectionModel):
    model_config = _CONFIG

    #: A host whose last broker beat is older than this is destroyed (both sides).
    deadline_seconds: float = Field(default=900.0, gt=0)
    #: A host that never beat counts from its rent time plus this grace (image pull, boot).
    boot_grace_seconds: float = Field(default=1_200.0, ge=0)
    #: A live host that beats and has no ready time this long after its rent is released. The
    #: default is above ``bootGraceSeconds`` plus ``deadlineSeconds``, so a host with no beat
    #: ends as a silent host. 0 turns the rule off. A pool can replace the value.
    ready_deadline_seconds: float = Field(default=2_400.0, ge=0)


class QuarantineSettings(SectionModel):
    """The quarantine of a machine whose hosts ended before they were ready."""

    model_config = _CONFIG

    #: Only the strikes of this window count.
    window_seconds: float = Field(default=2_592_000.0, gt=0)
    #: The quarantine in seconds for 1, 2 and 3 or more strikes. An empty list turns the
    #: quarantine off: strikes are still written, and no offer is skipped.
    steps: tuple[Annotated[float, Field(gt=0)], ...] = (86_400.0, 604_800.0, 2_592_000.0)


class PlacementSettings(SectionModel):
    """The control loop interval and the ``CopyRules`` of model-copy placement."""

    model_config = _CONFIG

    #: ``lw-fleet control`` runs one placement pass and the reapers this often.
    interval_seconds: float = Field(default=30.0, gt=0)

    #: The VRAM in MB that stays free on each host.
    floor_mb: int = Field(default=1024, ge=0)
    #: A copy with no running call for this long unloads, or goes first in an eviction.
    idle_unload_seconds: float = Field(default=600.0, ge=0)
    #: A copy that loads in less than this goes before the other copies in an eviction.
    cheap_load_seconds: float = Field(default=60.0, ge=0)
    #: This many failed rents of a pool in a row stop its rents for a while. 0 turns it off.
    rent_failures: int = Field(default=3, ge=0)
    #: Only the hosts created in this window count as failed rents.
    rent_failure_window_seconds: float = Field(default=3600.0, gt=0)
    #: The rents of the pool stop until this long after its newest failed rent.
    rent_suppress_seconds: float = Field(default=900.0, ge=0)
    #: After a gap, a pass releases, drains and reaps nothing for this long. 0 turns it off;
    #: ``lw dev`` sets 900, because a laptop control suspends.
    resume_grace_seconds: float = Field(default=0.0, ge=0)
    #: A pause longer than this between two passes is a gap. None: ``gap``.
    gap_seconds: float | None = Field(default=None, gt=0)
    quarantine: QuarantineSettings = QuarantineSettings()

    @property
    def gap(self) -> float:
        """``gapSeconds``, else four intervals and at least 120 seconds."""
        if self.gap_seconds is not None:
            return self.gap_seconds
        return max(120.0, 4 * self.interval_seconds)


class ImageSettings(SectionModel):
    """Registry digest resolve. With ``resolve``, a pool that names a ``gpu-image`` ``base`` and
    an image without a digest rents ``img-<base>-<code>`` when the registry has it, else
    ``base-<base>``, as ``<repository>@<digest>``."""

    model_config = _CONFIG

    resolve: bool = False
    #: The pull login of the control side for the registry lookups, or none for a public image.
    username: str = ""
    password: str = Field(default="", repr=False)
    #: The time limit of one registry request.
    registry_timeout_seconds: float = Field(default=REGISTRY_TIMEOUT_SECONDS, gt=0)


class TableSettings(SectionModel):
    model_config = _CONFIG

    hosts: str = Field(default="gpu_hosts", pattern=r"^[a-z_][a-z0-9_]{0,62}$")
    ledger: str = Field(default="gpu_cost_ledger", pattern=r"^[a-z_][a-z0-9_]{0,62}$")
    strikes: str = Field(default="gpu_machine_strikes", pattern=r"^[a-z_][a-z0-9_]{0,62}$")
    fleet_state: str = Field(default="gpu_fleet_state", pattern=r"^[a-z_][a-z0-9_]{0,62}$")
    limit_events: str = Field(default="gpu_limit_events", pattern=r"^[a-z_][a-z0-9_]{0,62}$")


class GpuSettings(SectionModel):
    """Section ``gpu``. ``plan`` holds the tables of the plan inline; ``planFile`` names a TOML
    file with the same tables. An inline entry replaces the one of the same name."""

    model_config = _CONFIG

    fleet: FleetSettings = FleetSettings()
    plan: dict[str, Any] = {}
    plan_file: str | None = None
    broker: BrokerSettings = BrokerSettings()
    budget: BudgetSettings = BudgetSettings()
    limit: LimitSettings = LimitSettings()
    #: True reads the live ``gpu.*`` settings of module ``config``. None: on when the settings hold
    #: a ``config`` section.
    live: bool | None = None
    watchdog: WatchdogSettings = WatchdogSettings()
    placement: PlacementSettings = PlacementSettings()
    images: ImageSettings = ImageSettings()
    #: ``sql`` keeps hosts and cost rows in Postgres (``db.url``); ``memory`` is for tests.
    store: Literal["sql", "memory"] = "sql"
    tables: TableSettings = TableSettings()
