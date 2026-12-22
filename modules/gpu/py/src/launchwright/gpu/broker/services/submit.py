"""Submit a typed call, or reuse the verified outputs of an earlier call with the same digest.

``GpuCalls.submit`` enqueues on the connection of the queue driver. ``submit_call_sync`` and
``submit_call`` add the job in the caller's transaction, so a task and its calls commit together.
With ``notify``, the end of the call resumes that wait event; a reused result resumes it at once.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass

from launchwright.queue import (
    QueueDriver,
    WaitingQueueDriver,
    WakeHook,
    enqueue,
    enqueue_sync,
    resume,
    resume_sync,
)
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession
from sqlalchemy.orm import Session

from .calls import CallPayload, CallRequest, ObjectRef
from .objects import CallObjects


@dataclass(frozen=True)
class Submitted:
    """A queued call (``call_id``) or a reused result (``outputs``, and no call id)."""

    digest: str
    call_id: str | None
    outputs: tuple[ObjectRef, ...] = ()

    @property
    def reused(self) -> bool:
        return self.call_id is None


def prepare_call(objects: CallObjects, request: CallRequest) -> Submitted | CallPayload:
    """The reused result of the digest when each output still matches, else the payload of a
    new call. Blocks on the store and holds no database lock. Raise ``gpu.call.input_invalid``
    when an input is missing or has another size."""
    digest = request.digest
    found = objects.reusable(request.service, digest)
    if found is not None:
        return Submitted(digest, None, found)
    objects.check_inputs(request.inputs)
    return CallPayload(
        digest=digest,
        version=request.version,
        inputs=list(request.inputs),
        params=request.params,
    )


def submit_call_sync(
    session: Session | Connection,
    request: CallRequest,
    *,
    objects: CallObjects,
    tenant_id: str | None = None,
    max_attempts: int = 5,
    table: str = "queue_jobs",
    wake: WakeHook | None = None,
    notify: str | None = None,
    inbound_table: str = "queue_inbound",
) -> Submitted:
    """Add a typed call in the open transaction of ``session``. A live job of the same digest
    and tenant returns its id and keeps its first ``notify``. ``wake`` runs after the commit of a
    ``Session``. A reused result resumes ``notify`` at once in the same transaction."""
    prepared = prepare_call(objects, request)
    if isinstance(prepared, Submitted):
        if notify is not None:
            resume_sync(session, notify, wake=wake, table=table, inbound_table=inbound_table)
        return prepared
    call_id = enqueue_sync(
        session,
        request.service,
        prepared.model_dump(mode="json"),
        wake=wake,
        tenant_id=tenant_id,
        dedupe_key=prepared.digest,
        max_attempts=max_attempts,
        table=table,
        notify=notify,
    )
    return Submitted(prepared.digest, call_id)


async def submit_call(
    session: AsyncSession | AsyncConnection,
    request: CallRequest,
    *,
    objects: CallObjects,
    tenant_id: str | None = None,
    max_attempts: int = 5,
    table: str = "queue_jobs",
    wake: WakeHook | None = None,
    notify: str | None = None,
    inbound_table: str = "queue_inbound",
) -> Submitted:
    """``submit_call_sync`` for an ``AsyncSession`` or an ``AsyncConnection``. The store reads
    run in a worker thread."""
    prepared = await asyncio.to_thread(prepare_call, objects, request)
    if isinstance(prepared, Submitted):
        if notify is not None:
            await resume(session, notify, wake=wake, table=table, inbound_table=inbound_table)
        return prepared
    call_id = await enqueue(
        session,
        request.service,
        prepared.model_dump(mode="json"),
        wake=wake,
        tenant_id=tenant_id,
        dedupe_key=prepared.digest,
        max_attempts=max_attempts,
        table=table,
        notify=notify,
    )
    return Submitted(prepared.digest, call_id)


class GpuCalls:
    """The caller side of typed calls. The job dedupe key is the digest, so two submits of one
    request in one tenant share the call while it is live. Two tenants never share a call."""

    def __init__(self, queue: QueueDriver, objects: CallObjects, *, max_attempts: int = 5) -> None:
        self.queue = queue
        self.objects = objects
        self.max_attempts = max_attempts

    async def submit(
        self, request: CallRequest, *, tenant_id: str | None = None, notify: str | None = None
    ) -> Submitted:
        """Reuse the outputs of the digest when each one still matches, else enqueue the call.
        A reused result resumes ``notify`` at once. Raise ``gpu.call.input_invalid`` when an
        input is missing or has another size."""
        prepared = await asyncio.to_thread(prepare_call, self.objects, request)
        if isinstance(prepared, Submitted):
            if notify is not None and isinstance(self.queue, WaitingQueueDriver):
                await self.queue.resume(notify)
            return prepared
        call_id = await self.queue.enqueue(
            request.service,
            prepared.model_dump(mode="json"),
            tenant_id=tenant_id,
            dedupe_key=prepared.digest,
            max_attempts=self.max_attempts,
            notify=notify,
        )
        return Submitted(prepared.digest, call_id)
