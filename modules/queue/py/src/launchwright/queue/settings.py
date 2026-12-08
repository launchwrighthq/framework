"""Settings section ``queue`` of launchwright-queue. Keys take snake or camel case.

The section is the same ``queue`` section that the TS side reads. Python reads the keys below and
ignores the TS-only keys (``scheduler``, ``outbox.transport``).
"""

from launchwright.kernel import ManagerConfig, SectionModel
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel

from .drivers.queue.contract import MAX_RESULT_BYTES
from .services.cleanup import CLEANUP_CHUNK
from .services.effect_page import MAX_PAGE_LIMIT
from .services.effects import MAX_EFFECT_RESULT_BYTES


class WorkerSettings(SectionModel):
    """The defaults of ``QueueManager.worker()``."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)
    ts_keys = frozenset({"maintenanceMs"})

    concurrency: int = Field(default=4, gt=0)
    poll_ms: int = Field(default=1_000, gt=0)
    lease_ms: int = Field(default=30_000, gt=0)
    heartbeat_ms: int = Field(default=10_000, gt=0)
    drain_seconds: float = Field(default=60, gt=0)
    """The time that the ``SyncWorker`` gives the running job after SIGTERM or SIGHUP."""
    lanes: list[str] | None = None
    """The lanes this process takes. None: every lane. A ``lanes`` argument of
    ``QueueManager.worker()`` wins, for example from ``lanes_flag`` or ``process_lanes``."""


class BackoffSettings(SectionModel):
    """The default retry delay of contracts/jobs/states.json."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    base_ms: int = Field(default=5_000, gt=0)
    max_ms: int = Field(default=3_600_000, gt=0)


class EffectSettings(SectionModel):
    """The reconciler of the effect ledger."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)
    ts_keys = frozenset({"batch"})

    reconcile_seconds: int = Field(default=30, gt=0)
    max_checks: int = Field(default=10, gt=0)
    orphan_seconds: float = Field(default=600, gt=0)
    """An effect whose check no pass took for this long escalates: no app has a check for it."""
    check_lease_ms: int = Field(default=300_000, gt=0)
    """How long one check holds an effect before another pass may take it again."""
    result_max_bytes: int = Field(default=MAX_EFFECT_RESULT_BYTES, gt=0)
    """The largest saved result of an effect, in bytes of JSON."""
    page_max: int = Field(default=MAX_PAGE_LIMIT, gt=0)
    """The largest page of the effect rows of an operator view."""


class RetentionSettings(SectionModel):
    """The ``queue.retention`` job: its cron and the age at which each kind of row goes."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    enabled: bool = True
    cron: str = "17 * * * *"
    jobs_ms: int = Field(default=7 * 86_400_000, gt=0)
    outbox_ms: int = Field(default=7 * 86_400_000, gt=0)
    inbound_ms: int = Field(default=30 * 86_400_000, gt=0)
    effects_days: int = Field(default=30, gt=0)
    chunk: int = Field(default=CLEANUP_CHUNK, gt=0)


class OutboxSettings(SectionModel):
    """The relay job ``queue.outbox_relay`` and its batches."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)
    ts_keys = frozenset({"transport"})

    relay: bool = True
    relay_cron: str = "*/5 * * * * *"
    batch: int = Field(default=100, gt=0)
    max_attempts: int = Field(default=10, gt=0)
    lease_ms: int = Field(default=60_000, gt=0)
    relay_max_batches: int = Field(default=50, gt=0)
    """The most batches of one relay run, so a busy outbox does not hold the lock for ever."""


class MetricsSettings(SectionModel):
    """The queue gauges and how often the leader sends them."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    enabled: bool = True
    interval_ms: int = Field(default=30_000, gt=0)


class KindsSettings(SectionModel):
    """The job kind contracts. ``root`` is the project root that holds ``contracts/jobs/kinds/``
    (default: the nearest folder with ``launchwright.config.ts``). ``app`` is the app of this
    process, whose worker must handle the kinds that the app owns."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    root: str | None = None
    app: str | None = None


class QueueSettings(ManagerConfig, SectionModel):
    """``default`` names the driver: ``postgres``, ``rabbitmq``, ``bullmq`` or ``fake``.
    ``drivers.<name>`` is its config. ``lanes`` maps each lane to its kind patterns."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)
    ts_keys = frozenset({"scheduler"})

    default: str = "postgres"
    worker: WorkerSettings = WorkerSettings()
    backoff: BackoffSettings = BackoffSettings()
    max_attempts: int = Field(default=5, gt=0)
    result_max_bytes: int = Field(default=MAX_RESULT_BYTES, gt=0)
    """The largest job result and saved job state, in bytes of JSON."""
    lanes: dict[str, list[str]] = Field(default_factory=dict)
    default_lane: str = "default"
    effects: EffectSettings = EffectSettings()
    retention: RetentionSettings = RetentionSettings()
    outbox: OutboxSettings = OutboxSettings()
    metrics: MetricsSettings = MetricsSettings()
    kinds: KindsSettings = KindsSettings()
