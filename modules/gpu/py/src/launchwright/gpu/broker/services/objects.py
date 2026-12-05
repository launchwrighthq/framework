"""The storage side of typed calls: the call record, presigned URLs, the output check and the
reuse manifest. Every method blocks on the store, so an async caller runs it in a thread.

An output counts only when the store holds an object at its slot key with the reported size and
sha256. ``object_sha256`` reads the checksum of the store, or hashes a stream of the body; it
never trusts the metadata of a writer.
"""

from __future__ import annotations

import logging
from collections.abc import Sequence

from launchwright.kernel import LaunchwrightError
from launchwright.storage import StorageDriver, object_sha256
from pydantic import ValidationError

from .calls import CallKeys, CallOutcome, CallPayload, CallRecord, ObjectRef
from .wire import InputUrl, OutputSlot

JSON = "application/json"

log = logging.getLogger("launchwright.gpu.broker")


def output_invalid(service: str, call_id: str, reason: str) -> LaunchwrightError:
    return LaunchwrightError(
        "gpu.call.output_invalid",
        f"the done of the call is refused: {reason}",
        context={"service": service, "call": call_id, "reason": reason},
    )


class CallObjects:
    """Typed call objects in one storage driver, at the keys of ``keys``."""

    def __init__(self, driver: StorageDriver, keys: CallKeys) -> None:
        self.driver = driver
        self.keys = keys

    def matches(self, ref: ObjectRef) -> bool:
        """True when the store holds ``ref.key`` with its size and sha256."""
        info = self.driver.head(ref.key)
        if info is None or info.size != ref.size:
            return False
        return object_sha256(self.driver, ref.key) == ref.sha256

    def check_inputs(self, inputs: Sequence[ObjectRef]) -> None:
        """Raise ``gpu.call.input_invalid`` when an input is missing or has another size."""
        for ref in inputs:
            info = self.driver.head(ref.key)
            if info is None or info.size != ref.size:
                raise LaunchwrightError(
                    "gpu.call.input_invalid",
                    "a call input is missing or has another size",
                    context={"key": ref.key},
                )

    def write_record(self, service: str, call_id: str, payload: CallPayload) -> None:
        """Keep the digest and the job kind of a claimed call for ``done``."""
        record = CallRecord(digest=payload.digest, service=service)
        self.driver.put(self.keys.record(call_id), record.model_dump_json(), content_type=JSON)

    def record_of(self, call_id: str) -> CallRecord | None:
        """The record of a claimed typed call, or None for an untyped call."""
        body = self.driver.get(self.keys.record(call_id))
        if body is None:
            return None
        try:
            return CallRecord.model_validate_json(body)
        except ValidationError as error:
            raise output_invalid("", call_id, "the call record is broken") from error

    def input_urls(self, payload: CallPayload, expires_in: int) -> list[InputUrl]:
        return [
            InputUrl(
                key=ref.key,
                sha256=ref.sha256,
                size=ref.size,
                url=self.driver.presign(ref.key, method="GET", expires_in=expires_in),
            )
            for ref in payload.inputs
        ]

    def output_slots(self, service: str, call_id: str, expires_in: int) -> list[OutputSlot]:
        return [
            OutputSlot(key=key, url=self.driver.presign(key, method="PUT", expires_in=expires_in))
            for key in self.keys.slots(service, call_id)
        ]

    def check_outputs(self, service: str, call_id: str, outputs: Sequence[ObjectRef]) -> None:
        """Raise ``gpu.call.output_invalid`` for no output at all, an output outside the slots
        of the call, a repeated slot, or an object whose size or sha256 differs."""
        if not outputs:
            raise output_invalid(service, call_id, "it reports no output")
        slots = set(self.keys.slots(service, call_id))
        keys = [ref.key for ref in outputs]
        if len(set(keys)) != len(keys):
            raise output_invalid(service, call_id, "an output names one slot twice")
        for ref in outputs:
            if ref.key not in slots:
                raise output_invalid(service, call_id, "an output is not a slot of the call")
            if not self.matches(ref):
                raise output_invalid(service, call_id, "an output is missing or differs")

    def write_manifest(self, service: str, outcome: CallOutcome) -> None:
        """Keep the verified outputs of a digest. An empty list is never kept: it would reuse
        nothing on every later submit."""
        if not outcome.outputs:
            raise output_invalid(service, outcome.digest, "it reports no output")
        key = self.keys.manifest(service, outcome.digest)
        self.driver.put(key, outcome.model_dump_json(), content_type=JSON)

    def reusable(self, service: str, digest: str) -> tuple[ObjectRef, ...] | None:
        """The outputs of an earlier call with ``digest`` when each one still matches. A manifest
        with no output, or with a missing or changed one, is deleted, so the call runs again."""
        key = self.keys.manifest(service, digest)
        body = self.driver.get(key)
        if body is None:
            return None
        try:
            outcome = CallOutcome.model_validate_json(body)
        except ValidationError:
            outcome = None
        if (
            outcome is not None
            and outcome.digest == digest
            and outcome.outputs
            and all(self.matches(ref) for ref in outcome.outputs)
        ):
            return tuple(outcome.outputs)
        log.warning("call manifest is stale; deleted", extra={"service": service})
        self.driver.delete(key)
        return None
