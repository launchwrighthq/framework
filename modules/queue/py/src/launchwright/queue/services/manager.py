"""The queue manager: drivers by name, dispatch, workers and the capability check."""

from __future__ import annotations

import logging
from collections.abc import Iterable, Mapping
from datetime import datetime
from pathlib import Path
from typing import Any, ClassVar

import psycopg
from launchwright.kernel import (
    BootError,
    Clock,
    DriverFactory,
    EventBus,
    LaunchwrightError,
    Manager,
    load_apps,
    project_root,
)
from pydantic import BaseModel

from ..drivers.queue.bullmq import BullMqQueueDriver
from ..drivers.queue.contract import LeaseLostHook, QueueDriver
from ..drivers.queue.fake import FakeQueueDriver
from ..drivers.queue.postgres import PostgresQueueDriver
from ..drivers.queue.rabbitmq import RabbitMqQueueDriver
from ..settings import QueueSettings
from .affinity import Affinity
from .effect_store import EffectStore, effect_store
from .effects import Done, EffectQuota, NotDone
from .enqueue import enqueue_psycopg
from .job import Backoff, JobDef
from .kinds import KindContracts, RemoteJob
from .lanes import LaneRoutes, Lanes
from .reconcile import Reconciler, ReconcilerDef
from .sync_worker import Beat, BeforeClaim, OnIdle, SyncWorker, SyncWorkerOptions
from .worker import Worker, WorkerOptions, make_ledger


class QueueManager(Manager[QueueDriver]):
    """The manager of the ``queue`` driver kind: ``postgres``, ``rabbitmq``, ``bullmq`` and
    ``fake``."""

    kind: ClassVar[str] = "queue"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "postgres": lambda cfg: PostgresQueueDriver(cfg),
        "rabbitmq": lambda cfg: RabbitMqQueueDriver(cfg),
        "bullmq": lambda cfg: BullMqQueueDriver(cfg),
        "fake": lambda cfg: FakeQueueDriver(),
    }

    def __init__(
        self,
        config: QueueSettings | Mapping[str, Any],
        logger: logging.Logger | None = None,
        *,
        clock: Clock | None = None,
    ) -> None:
        """``clock`` is the app clock of the ``fake`` driver. The ``postgres``, ``rabbitmq`` and
        ``bullmq`` drivers keep the database clock, ``now()``, so replicas agree on time despite
        clock drift."""
        settings = (
            config if isinstance(config, QueueSettings) else QueueSettings.model_validate(config)
        )
        super().__init__(settings)
        self.settings = settings
        self.logger = logger or logging.getLogger("launchwright.queue")
        self.lanes = Lanes(settings.lanes, settings.default_lane)
        result_max, page_max = settings.result_max_bytes, settings.effects.page_max
        self._factories["postgres"] = lambda cfg: PostgresQueueDriver(
            cfg, result_max_bytes=result_max, effect_page_max=page_max
        )
        self._factories["rabbitmq"] = lambda cfg: RabbitMqQueueDriver(
            cfg, result_max_bytes=result_max, effect_page_max=page_max
        )
        self._factories["bullmq"] = lambda cfg: BullMqQueueDriver(
            cfg, result_max_bytes=result_max, effect_page_max=page_max
        )
        self._factories["fake"] = lambda cfg: FakeQueueDriver(
            clock, result_max_bytes=result_max, effect_page_max=page_max
        )
        self._contracts: tuple[KindContracts | None] | None = None

    def kinds_root(self) -> Path:
        """The project root of the kind contracts: settings ``kinds.root``, else the nearest
        folder with ``launchwright.config.ts``."""
        root = self.settings.kinds.root
        return Path(root) if root is not None else project_root(Path.cwd())

    def kinds(self) -> KindContracts | None:
        """The job kind contracts of the project, read once per manager. None when the project
        has no ``contracts/jobs/kinds/`` folder: dispatch and the workers then check no kind."""
        if self._contracts is None:
            self._contracts = (KindContracts.load(self.kinds_root()),)
        return self._contracts[0]

    def check_kinds(self, jobs: Iterable[JobDef], app: str | None = None) -> None:
        """Check the handlers of a worker of ``app`` (default: settings ``kinds.app``) against
        the kind contracts. Raise ``BootError`` ``queue.kind.unhandled`` and ``queue.kind.owner``.
        Does nothing with no kinds folder or no app."""
        contracts = self.kinds()
        name = app if app is not None else self.settings.kinds.app
        if contracts is not None and name is not None:
            contracts.check_worker(name, [j.kind for j in jobs])

    def _driver_clock(self) -> Clock | None:
        """The clock of the default driver, as TS ``driver.clock``: a worker and the reconciler
        read the time that the driver judges due times by. None gives the system clock."""
        own: Clock | None = getattr(self.driver(), "clock", None)
        return own

    def check_jobs(self, jobs: Iterable[JobDef]) -> None:
        """Raise ``BootError`` when the default driver lacks a capability that a job needs, or
        when a kind matches two lanes with patterns of equal length."""
        d = self.driver()
        for j in jobs:
            missing = [cap for cap in j.needs if not d.supports(cap)]
            if missing:
                raise BootError(
                    "queue.capability",
                    f"queue driver '{d.name}' lacks the capabilities {missing} "
                    f"that job '{j.kind}' needs",
                    module="queue",
                    key="queue.default",
                    context={"job": j.kind, "capabilities": missing},
                )
            try:
                self.lanes.lane_of(j.kind)
            except LaunchwrightError as error:
                raise BootError(
                    error.code, error.message, module="queue", key="queue.lanes"
                ) from error

    async def dispatch(
        self,
        job: JobDef | RemoteJob | str,
        payload: BaseModel | dict[str, Any],
        *,
        tenant_id: str | None = None,
        run_at: datetime | None = None,
        priority: int = 0,
        dedupe_key: str | None = None,
        id: str | None = None,
        affinity: str | None = None,
        notify: str | None = None,
        conn: psycopg.AsyncConnection[Any] | None = None,
    ) -> str:
        """Enqueue a job on the default driver and return its id. A model goes in as JSON.
        ``id`` is a caller job id (a UUID), and ``affinity`` limits the claim to a worker of
        that affinity. ``notify`` is a resume event that the end of the job resumes. A
        ``remote_job`` reference is checked against its kind contract: ``queue.kind.unknown``,
        ``queue.kind.owner.missing`` and ``queue.payload.invalid``. With no kinds folder, its
        payload goes as it is. ``conn`` is an open psycopg transaction: the row commits with it
        and gets no wake, and a driver without job rows raises ``queue.capability``. A None
        ``tenant_id`` takes the ambient tenant; ``with as_tenant(None)`` gives a system job."""
        kind = job if isinstance(job, str) else job.kind
        max_attempts = job.max_attempts if isinstance(job, JobDef) else self.settings.max_attempts
        if isinstance(job, JobDef) and job.payload is not None and isinstance(payload, dict):
            payload = job.parse(payload)
        data = payload.model_dump(mode="json") if isinstance(payload, BaseModel) else payload
        contracts = self.kinds() if isinstance(job, RemoteJob) else None
        if contracts is not None:
            contracts.check_dispatch(kind, data, load_apps(self.kinds_root()))
        options: dict[str, Any] = {
            "notify": notify,
            "tenant_id": tenant_id,
            "run_at": run_at,
            "priority": priority,
            "dedupe_key": dedupe_key,
            "max_attempts": max_attempts,
            "id": id,
            "affinity": affinity,
        }
        if conn is not None:
            return (await enqueue_psycopg(conn, kind, data, driver=self.driver(), **options)).id
        return await self.driver().enqueue(kind, data, **options)

    def _lanes(self, lanes: list[str] | None) -> list[str] | None:
        """The lanes of a worker: the argument, else settings ``worker.lanes``."""
        return lanes if lanes is not None else self.settings.worker.lanes

    def _of_lanes(
        self, jobs: Iterable[JobDef], lanes: list[str] | None
    ) -> tuple[list[JobDef], LaneRoutes | None]:
        """The jobs that can belong to ``lanes``, and the claim filter of their payload rules."""
        found = list(jobs)
        kept = self.lanes.select([j.kind for j in found], lanes)
        return [j for j in found if j.kind in kept], self.lanes.routes(kept, lanes)

    def worker(
        self,
        jobs: Iterable[JobDef],
        *,
        concurrency: int | None = None,
        owner: str | None = None,
        lanes: list[str] | None = None,
        quota: EffectQuota | None = None,
        affinity: Affinity | None = None,
        on_lease_lost: LeaseLostHook | None = None,
        app: str | None = None,
    ) -> Worker:
        """An async worker on the default driver, with the timings of settings ``worker``. With
        ``lanes`` (default: settings ``worker.lanes``), it runs only the jobs of those lanes.
        With ``affinity`` (one value, a set, or a function called before each claim), it also
        claims the jobs of those values. ``on_lease_lost`` gets each job whose lease its sweep
        ended. With kind contracts, ``app`` (default: settings ``kinds.app``) must handle each
        kind it owns and no kind of another app: ``BootError`` ``queue.kind.unhandled`` and
        ``queue.kind.owner``."""
        w, b = self.settings.worker, self.settings.backoff
        jobs = list(jobs)
        self.check_kinds(jobs, app)
        lanes = self._lanes(lanes)
        chosen, routes = self._of_lanes(jobs, lanes)
        options = WorkerOptions(
            concurrency=concurrency or w.concurrency,
            owner=owner,
            lease_ms=w.lease_ms,
            heartbeat_ms=w.heartbeat_ms,
            poll_ms=w.poll_ms,
            backoff=Backoff(b.base_ms, b.max_ms),
            logger=self.logger,
            lanes=lanes,
            quota=quota,
            affinity=affinity,
            routes=routes,
            on_lease_lost=on_lease_lost,
            clock=self._driver_clock(),
            effect_result_max_bytes=self.settings.effects.result_max_bytes,
        )
        return Worker(self.driver(), chosen, options)

    def sync_worker(
        self,
        jobs: Iterable[JobDef],
        *,
        owner: str | None = None,
        lanes: list[str] | None = None,
        quota: EffectQuota | None = None,
        affinity: Affinity | None = None,
        on_lease_lost: LeaseLostHook | None = None,
        before_claim: BeforeClaim | None = None,
        on_idle: OnIdle | None = None,
        beat: Beat | None = None,
        app: str | None = None,
    ) -> SyncWorker:
        """A ``SyncWorker`` for ``def`` handlers on the default driver, with the
        lanes, ``affinity`` and ``on_lease_lost`` of ``worker()`` and the loop hooks of
        ``SyncWorker``. ``app`` is checked against the kind contracts as in ``worker()``."""
        w, b = self.settings.worker, self.settings.backoff
        jobs = list(jobs)
        self.check_kinds(jobs, app)
        lanes = self._lanes(lanes)
        chosen, routes = self._of_lanes(jobs, lanes)
        options = SyncWorkerOptions(
            owner=owner,
            lease_ms=w.lease_ms,
            heartbeat_ms=w.heartbeat_ms,
            poll_ms=w.poll_ms,
            drain_s=w.drain_seconds,
            backoff=Backoff(b.base_ms, b.max_ms),
            logger=self.logger,
            lanes=lanes,
            quota=quota,
            affinity=affinity,
            routes=routes,
            on_lease_lost=on_lease_lost,
            before_claim=before_claim,
            on_idle=on_idle,
            beat=beat,
            clock=self._driver_clock(),
            effect_result_max_bytes=self.settings.effects.result_max_bytes,
        )
        return SyncWorker(self.driver(), chosen, options)

    def effects(self) -> EffectStore:
        """The effect ledger of the default driver. Raise ``queue.effect.ledger`` without one."""
        store = effect_store(self.driver())
        if store is None:
            raise LaunchwrightError(
                "queue.effect.ledger",
                f"queue driver '{self.driver().name}' has no effect ledger",
            )
        return store

    async def decide_effect(
        self, effect_id: str, decision: Done | NotDone, *, quota: EffectQuota | None = None
    ) -> None:
        """Settle an ``uncertain`` effect by an operator decision and resume its job, as TS
        ``QueueManager.decideEffect`` does. ``Done(result)`` confirms it and ``NotDone()``
        fails it; ``quota`` commits or releases its hold. The caller writes the audit row.
        Raise ``queue.effect.state`` when the effect is not ``uncertain``."""
        await self.reconciler([], quota=quota).decide(effect_id, decision)

    def reconciler(
        self,
        checks: Iterable[ReconcilerDef],
        *,
        quota: EffectQuota | None = None,
        events: EventBus | None = None,
    ) -> Reconciler:
        """The reconcile pass of the default driver with settings ``effects``."""
        ledger = make_ledger(
            self.driver(), self.effects(), quota, self.settings.effects.result_max_bytes
        )
        if ledger is None:
            raise LaunchwrightError("queue.effect.ledger", "the queue driver has no ledger")
        b = self.settings.backoff
        return Reconciler(
            ledger.store,
            ledger.resume,
            checks,
            quota=quota,
            max_checks=self.settings.effects.max_checks,
            every_s=self.settings.effects.reconcile_seconds,
            orphan_s=self.settings.effects.orphan_seconds,
            check_lease_ms=self.settings.effects.check_lease_ms,
            backoff=Backoff(b.base_ms, b.max_ms),
            result_max_bytes=self.settings.effects.result_max_bytes,
            events=events,
            clock=self._driver_clock(),
            logger=self.logger,
        )
