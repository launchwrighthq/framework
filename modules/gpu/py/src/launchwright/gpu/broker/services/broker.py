"""The broker: the only service that a GPU host talks to.

A host holds a broker token and nothing else of the project. Through the broker it
registers, beats, claims calls from the shared job table with a lease, renews the lease, ends a
call with ``done`` or ``fail``, and gets a presigned URL for a weight blob. The broker holds the
database and store credentials; the host never does.

A call is a job of the ``launchwright.queue`` job table whose kind is a service of the host.
The owner of the lease is the host id, so a host can end only the calls that it holds.

Register and each beat carry the running code of the host. The broker writes its base, code and
release into the host row, so every broker replica and the placement runner read them. A beat
with a VRAM reading writes it there too.

Each beat names the target code of the host: the code of the pool variant of its trust level
(``Pool.variant``). With a ``PassSource``, the broker reads the plan from it at most once per
``pass_seconds``; a replica keeps only that rebuildable copy. ``overlay_url`` signs the overlay
of the target code for a host with no store key (``overlay.py``).

A host claims the jobs with no group and those of its own group (``call_groups.py``). A host that
a limit stops claims nothing, and its agent does not drain, so the host serves again when the
limit lifts. Each beat answers the live settings of the services of the host.

A typed call (``calls.py``) gets presigned URLs for its inputs and output slots at claim. Its
``done`` needs one output at least, and checks each one in the store first (``objects.py``), so
an output with another size or sha256 never reaches ``done``. A host writes a weight blob back
through ``weight_upload``, ``weight_commit`` and ``weight_abort`` (``uploads.py``).
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable, Collection
from dataclasses import asdict
from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from launchwright.kernel import LaunchwrightError
from launchwright.queue import ClaimedJob, JobTable, QueueDriver
from launchwright.storage import StorageDriver, StorageManager
from pydantic import ValidationError

from ...cost.services.cost import CostMeter, now_utc
from ...services.sql_store import SqlFleetStore
from ...services.store import FleetStore, HostRecord, reports_ready
from ...settings import BrokerSettings, FleetSettings
from . import tokens
from .call_groups import CallGroups, StateCache, host_affinity
from .calls import CallKeys, CallOutcome, CallPayload, ObjectRef, version_routes
from .objects import CallObjects, output_invalid
from .overlay import code_refused, overlay_reply
from .signing import WeightUrlSigner
from .unclaimed_hosts import claim_host
from .uploads import UploadLimits, WeightUploads
from .wire import (
    BeatReply,
    Call,
    CodeReport,
    OverlayReply,
    RegisterReply,
    ServiceBeat,
    ServiceTuning,
    WeightAbortBody,
    WeightCommitBody,
    WeightCommitReply,
    WeightReply,
    WeightUploadBody,
    WeightUploadReply,
    service_fields,
)

if TYPE_CHECKING:
    # The placement package imports the broker wire through the agent, so this import waits.
    from ...placement.services.passes import PassSource
    from ...placement.services.plan import FleetPlan, Pool

log = logging.getLogger("launchwright.gpu.broker")

LABEL_PREFIX: str = FleetSettings.model_fields["label_prefix"].default


def code_fields(code: CodeReport | None) -> dict[str, object]:
    """The host row fields of a code report. No report changes nothing."""
    if code is None:
        return {}
    return {"base": code.base, "code": code.code, "release": code.release}


def _leaves(host: HostRecord) -> bool:
    return host.drain or host.state == "draining"


class Broker:
    """The broker service. ``weight_digests`` limits weight URLs and uploads to these sha256
    values. ``plan`` names the target code of each pool. Typed calls keep their objects in the
    default storage driver at the keys of ``calls``. ``passes`` replaces ``plan`` at most once
    per ``pass_seconds``. ``label_prefix`` is ``gpu.fleet.labelPrefix``: the label of a host with
    no environment tells whether this broker may claim it."""

    def __init__(
        self,
        store: FleetStore,
        queue: QueueDriver,
        settings: BrokerSettings,
        *,
        storage: StorageManager | None = None,
        meter: CostMeter | None = None,
        weight_digests: Collection[str] | None = None,
        beat_seconds: float = 30.0,
        clock: Callable[[], datetime] = now_utc,
        plan: FleetPlan | None = None,
        calls: CallKeys | None = None,
        upload_limits: UploadLimits | None = None,
        passes: PassSource | None = None,
        pass_seconds: float = 30.0,
        label_prefix: str = LABEL_PREFIX,
    ) -> None:
        if isinstance(store, SqlFleetStore) and store.environment is None:
            log.warning(
                "the broker store has no environment, so it refuses each host of a named fleet; "
                "build SqlFleetStore with environment=<gpu.fleet.environment>"
            )
        self.label_prefix = label_prefix
        self.plan = plan
        self.passes = passes
        self.pass_seconds = pass_seconds
        self._passed_at: datetime | None = None
        self.calls = calls or CallKeys()
        self.upload_limits = upload_limits or UploadLimits()
        self.store = store
        self.queue = queue
        self.settings = settings
        self.storage = storage
        self.meter = meter or CostMeter(store, clock)
        self.weight_digests = None if weight_digests is None else frozenset(weight_digests)
        self.beat_seconds = beat_seconds
        self.clock = clock
        self.states = StateCache(store, lambda: self.clock())
        seed = settings.weights.signing_key
        self.signer = None if seed is None else WeightUrlSigner(seed)

    async def host(self, token: str) -> HostRecord:
        """The live host of a bearer token. Raise ``TokenRefused``."""
        claim = None if self.store.environment is None else self._claim_host
        return await tokens.verify(self.store, token, claim)

    async def _claim_host(self, host: HostRecord) -> HostRecord | None:
        job_table = getattr(self.queue, "job_table", None)
        found = job_table() if callable(job_table) else None
        return await claim_host(
            self.store,
            host,
            await self.current_plan(),
            label_prefix=self.label_prefix,
            jobs_table=found.table if isinstance(found, JobTable) else None,
        )

    async def register(
        self,
        token: str,
        code: CodeReport | None = None,
        *,
        services: list[ServiceBeat] | None = None,
        agent: str | None = None,
    ) -> RegisterReply:
        host = await self.host(token)
        now = self.clock()
        changes: dict[str, object] = {
            "last_beat_at": now,
            "agent": agent,
            **code_fields(code),
            **service_fields(services),
        }
        if host.registered_at is None:
            changes["registered_at"] = now
        if host.state in ("requested", "starting"):
            changes["state"] = "running"
        host = await self.store.update_host(host.id, **changes)
        return RegisterReply(
            host_id=host.id,
            services=list(host.services),
            lease_ms=self.settings.lease_ms,
            beat_seconds=self.beat_seconds,
        )

    async def beat(
        self,
        token: str,
        busy: int,
        code: CodeReport | None = None,
        *,
        vram_total_mb: int | None = None,
        vram_free_mb: int | None = None,
        services: list[ServiceBeat] | None = None,
        agent: str | None = None,
    ) -> BeatReply:
        """Record a beat. The reply says whether the host must drain, and names the code of
        its pool when the host must take an overlay. A VRAM value or a ``services`` report that
        the beat leaves out keeps its stored value. The first report with every service ready
        sets the ready time of the host, and no later beat moves it. ``agent`` is the version of
        an agent that takes service settings, and None clears the stored one."""
        host = await self.host(token)
        now = self.clock()
        changes: dict[str, object] = {"last_beat_at": now, "busy": busy, "agent": agent}
        report = [(s.name, s.state) for s in services or ()]
        if host.ready_at is None and reports_ready(host.services, report):
            changes["ready_at"] = now
        if vram_total_mb is not None:
            changes["vram_total_mb"] = vram_total_mb
        if vram_free_mb is not None:
            changes["vram_free_mb"] = vram_free_mb
        if host.state in ("requested", "starting"):
            changes["state"] = "running"
        changes.update(code_fields(code))
        changes.update(service_fields(services))
        host = await self.store.update_host(host.id, **changes)
        drain = _leaves(host)
        return BeatReply(
            drain=drain,
            code=None if drain else await self.target_code(host),
            services=await self.service_settings(host),
        )

    async def service_settings(self, host: HostRecord) -> dict[str, ServiceTuning]:
        """The live settings of the services of ``host``, without a service that has none."""
        view = await self.states.view()
        found = {
            name: ServiceTuning(**asdict(view.service_settings(name))) for name in host.services
        }
        return {name: tuning for name, tuning in found.items() if tuning != ServiceTuning()}

    async def call_groups(self) -> CallGroups:
        """The plan and the state in force, for the group rules of a submit."""
        return CallGroups(await self.current_plan(), await self.states.view(), self.clock())

    async def current_plan(self) -> FleetPlan | None:
        """The plan in force. A source error logs its code and keeps the last plan."""
        now = self.clock()
        last = self._passed_at
        due = last is None or (now - last).total_seconds() >= self.pass_seconds
        if self.passes is None or not due:
            return self.plan
        # The placement package imports the broker wire through the agent, so this import waits.
        from ...placement.services.passes import read_values

        self._passed_at = now
        try:
            values = await read_values(self.passes)
        except LaunchwrightError as error:
            log.warning("broker pass source failed", extra={"code": error.code})
            return self.plan
        if values.plan is not None:
            self.plan = values.plan
        return self.plan

    async def target_pool(self, host: HostRecord) -> Pool | None:
        """The pool of ``host`` with the image, base and code of its trust level."""
        plan = await self.current_plan()
        pool = None if plan is None else plan.pools.get(host.pool)
        return None if pool is None else pool.variant(host.trust)

    async def target_code(self, host: HostRecord) -> str | None:
        """The code half that the pool variant of ``host`` names, when the host must take it."""
        pool = await self.target_pool(host)
        return None if pool is None else pool.overlay_code(host.base, host.code)

    async def overlay_url(self, token: str, code: str, target: str) -> OverlayReply:
        """A presigned GET of the overlay ``code`` of ``target`` on the base of the host. Raise
        ``gpu.overlay.code`` when ``code`` is not the code of the pool variant of the host."""
        host = await self.host(token)
        pool = await self.target_pool(host)
        if pool is None or pool.code != code:
            raise code_refused(code, "the pool of the host names another code")
        if host.base is None or pool.other_base(host.base):
            raise code_refused(code, "the host reports no base of its pool")
        overlay = self.settings.overlay
        driver = self._storage().driver(overlay.driver)
        return await asyncio.to_thread(
            overlay_reply,
            driver,
            overlay.prefix,
            target,
            host.base,
            code,
            expires_in=self.settings.weights.expires_seconds,
            now=self.clock(),
        )

    def _services(self, host: HostRecord, wanted: list[str] | None) -> list[str]:
        if wanted is None:
            return list(host.services)
        refused = sorted(set(wanted) - set(host.services))
        if refused:
            raise LaunchwrightError(
                "gpu.broker.service",
                "the host token does not allow these services",
                context={"services": refused},
            )
        return list(wanted)

    async def claim(self, token: str, services: list[str] | None, limit: int) -> list[Call]:
        host = await self.host(token)
        kinds = self._services(host, services)
        if not kinds or _leaves(host) or host.stop_at is not None:
            return []
        plan = await self.current_plan()
        pool = None if plan is None else plan.pools.get(host.pool)
        # Only a pool that needs the option passes it, so a queue driver without it goes on.
        only = {"only_affinity": True} if pool is not None and pool.own_jobs_only else {}
        jobs = await self.queue.claim(
            kinds,
            host.id,
            self.settings.lease_ms,
            min(limit, self.settings.max_claim),
            affinity=host_affinity(host, pool),
            routes=version_routes(kinds, host.service_states),
            **only,
        )
        if jobs:
            host = await self.store.update_host(host.id, last_work_at=self.clock())
            if not host.live or host.stop_at is not None:
                for job in jobs:
                    await self.queue.release(job.id, host.id)
                return []
        calls = [await self._call(job, host.id) for job in jobs]
        return [call for call in calls if call is not None]

    def _storage(self) -> StorageManager:
        if self.storage is None:
            raise LaunchwrightError(
                "gpu.broker.weight_store", "the broker has no storage for call or weight URLs"
            )
        return self.storage

    @property
    def objects(self) -> CallObjects:
        return CallObjects(self._storage().driver(None), self.calls)

    async def _call(self, job: ClaimedJob, owner: str) -> Call | None:
        """The call of a claimed job. A typed payload that does not parse ends the job dead."""
        call = Call(
            id=job.id,
            service=job.kind,
            payload=job.payload,
            attempts=job.attempts,
            lease_ms=self.settings.lease_ms,
        )
        if "digest" not in job.payload:
            return call
        try:
            payload = CallPayload.model_validate(job.payload)
        except ValidationError:
            await self.queue.fail(job.id, "gpu.call.input_invalid", None, owner=owner)
            return None
        return await asyncio.to_thread(self._typed, call, payload)

    def _typed(self, call: Call, payload: CallPayload) -> Call:
        objects = self.objects
        objects.write_record(call.service, call.id, payload)
        seconds = max(self.settings.call_url_seconds, self.settings.lease_ms // 1000)
        return call.model_copy(
            update={
                "digest": payload.digest,
                "params": payload.params,
                "inputs": objects.input_urls(payload, seconds),
                "outputs": objects.output_slots(call.service, call.id, seconds),
                "urls_seconds": seconds,
            }
        )

    async def renew(self, token: str, call_id: str) -> None:
        host = await self.host(token)
        await self.queue.heartbeat(call_id, self.settings.lease_ms, owner=host.id)

    async def done(
        self,
        token: str,
        call_id: str,
        service: str,
        seconds: float,
        outputs: list[ObjectRef] | None = None,
    ) -> None:
        """End a call. ``seconds`` is the machine time of the call that the host measured. A
        typed call ends only when every reported output matches the store."""
        host = await self.host(token)
        self._services(host, [service])
        outcome = await self._checked(host.id, call_id, service, outputs or [])
        result = None if outcome is None else outcome.model_dump()
        await self.queue.complete(call_id, owner=host.id, result=result)
        if outcome is not None:
            await asyncio.to_thread(self.objects.write_manifest, service, outcome)
        now = self.clock()
        await self.store.update_host(host.id, last_work_at=now)
        alive = (now - (host.registered_at or host.created_at)).total_seconds()
        await self.meter.record_call(host, service, call_id, min(seconds, max(alive, 0.0)))

    async def _checked(
        self, owner: str, call_id: str, service: str, outputs: list[ObjectRef]
    ) -> CallOutcome | None:
        """The outcome of a typed call after its output check; None for an untyped call. The
        lease check comes first, so a host that does not hold the call makes the store hash
        nothing. The record of the claim names the job kind, so a ``done`` with another
        service of the host cannot skip the check."""
        if self.storage is None and not outputs:
            return None
        await self.queue.heartbeat(call_id, self.settings.lease_ms, owner=owner)
        objects = self.objects
        record = await asyncio.to_thread(objects.record_of, call_id)
        if record is None:
            if outputs:
                raise output_invalid(service, call_id, "the call has no output slots")
            return None
        if record.service != service:
            raise output_invalid(service, call_id, "it names another service than the call")
        await asyncio.to_thread(objects.check_outputs, service, call_id, outputs)
        return CallOutcome(digest=record.digest, outputs=outputs)

    async def fail(self, token: str, call_id: str, error: str, retry: bool) -> None:
        host = await self.host(token)
        retry_at = self.clock() + timedelta(seconds=self.settings.retry_seconds) if retry else None
        text = error[:2000]
        await self.queue.fail(call_id, text, retry_at, owner=host.id)
        await self.store.update_host(host.id, last_work_at=self.clock())

    def _weight_driver(self, sha256: str) -> StorageDriver:
        if self.weight_digests is not None and sha256 not in self.weight_digests:
            raise LaunchwrightError(
                "gpu.broker.weight", "the weight is not in the lock", context={"sha256": sha256}
            )
        return self._storage().driver(self.settings.weights.driver)

    def _uploads(self, sha256: str) -> WeightUploads:
        weights = self.settings.weights
        driver = self._weight_driver(sha256)
        return WeightUploads(
            driver,
            weights.prefix,
            self.upload_limits,
            weights.expires_seconds,
            self.clock,
            weights.upload_max_bytes,
        )

    async def weight_upload(self, token: str, body: WeightUploadBody) -> WeightUploadReply:
        """The upload URLs of a weight blob that the host fetched from its source."""
        host = await self.host(token)
        return await asyncio.to_thread(self._uploads(body.sha256).grant, host.id, body)

    async def weight_commit(self, token: str, body: WeightCommitBody) -> WeightCommitReply:
        """Check the uploaded blob and store it at ``<prefix>/sha256/<hex>``."""
        host = await self.host(token)
        return await asyncio.to_thread(self._uploads(body.sha256).commit, host.id, body)

    async def weight_abort(self, token: str, body: WeightAbortBody) -> None:
        """Drop a multipart upload that the host cannot finish."""
        host = await self.host(token)
        await asyncio.to_thread(self._uploads(body.sha256).abort, host.id, body)

    async def weight_url(self, token: str, sha256: str) -> WeightReply:
        """A presigned GET for the weight blob ``<prefix>/sha256/<hex>``."""
        await self.host(token)
        weights = self.settings.weights
        driver = self._weight_driver(sha256)
        key = f"{weights.prefix.rstrip('/')}/sha256/{sha256}"
        if driver.head(key) is None:
            raise LaunchwrightError(
                "gpu.broker.weight",
                "the weight store does not hold the blob",
                context={"sha256": sha256},
            )
        url = driver.presign(key, method="GET", expires_in=weights.expires_seconds)
        expires_at = int(self.clock().timestamp()) + weights.expires_seconds
        signature = None if self.signer is None else self.signer.sign(sha256, expires_at, url)
        return WeightReply(
            url=url,
            expires_in=weights.expires_seconds,
            sha256=sha256,
            expires_at=expires_at,
            signature=signature,
        )
