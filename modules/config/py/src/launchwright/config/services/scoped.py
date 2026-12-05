"""A view of ``ConfigReader`` with the scope ids of one read bound, from ``reader.for_scope``."""

from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from launchwright.config.services.reader import ConfigReader, StoredRow


class ScopedReader:
    """Reads keys with the precedence of the reader and the ids of ``for_scope``.

    ``tenant_id`` is the id of the tenant row. ``scope_ids`` holds the id of each custom scope.
    """

    def __init__(
        self, reader: ConfigReader, tenant_id: str | None, scope_ids: Mapping[str, str]
    ) -> None:
        self.reader = reader
        self.tenant_id = tenant_id
        self.scope_ids = dict(scope_ids)

    def winner(self, key: str) -> StoredRow | None:
        return self.reader.winner(key, self.tenant_id, self.scope_ids)

    def get(self, key: str) -> Any:
        return self.reader.get(key, tenant_id=self.tenant_id, scope_ids=self.scope_ids)

    def get_or_throw(self, key: str) -> Any:
        return self.reader.get_or_throw(key, tenant_id=self.tenant_id, scope_ids=self.scope_ids)
