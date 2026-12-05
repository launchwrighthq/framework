"""Helpers of the training tests: a catalog stand-in and a fake storage."""

from datetime import UTC, datetime
from typing import Any

from launchwright.lora import LoraRecord, LoraRegistration
from launchwright.storage import StorageManager

T1 = "0190f0f0-0000-7000-8000-000000000001"


class Registry:
    """A catalog stand-in that keeps the register calls."""

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []

    async def register(self, entry: LoraRegistration) -> LoraRecord:
        self.calls.append(
            {
                "tenant_id": entry.tenant_id,
                "owner_kind": entry.owner_kind,
                "storage_key": entry.storage_key,
                "meta": entry.meta,
            }
        )
        now = datetime.now(UTC)
        return LoraRecord(
            id="0190f0f0-0000-7000-8000-0000000000ff",
            tenant_id=entry.tenant_id,
            owner_kind=entry.owner_kind,
            owner_id=entry.owner_id or entry.tenant_id,
            name=entry.name,
            version=1,
            base_model=entry.base_model,
            trigger_words=tuple(entry.trigger_words),
            sha256=entry.sha256,
            size_bytes=entry.size_bytes,
            storage_key=entry.storage_key,
            trainer=entry.trainer,
            meta=entry.meta,
            review_status="pending",
            reviewed_by=None,
            review_reason=None,
            reviewed_at=None,
            created_by=entry.created_by,
            created_at=now,
            updated_at=now,
        )


def storage(**templates: Any) -> StorageManager:
    return StorageManager({"default": "fake", "templates": templates})
