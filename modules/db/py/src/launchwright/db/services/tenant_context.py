"""The ambient tenant: a context variable that a job or a command sets once for its work.

Each asyncio task has its own copy, so parallel jobs never mix. A new thread starts without a
tenant; ``asyncio.to_thread`` keeps it.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar

from launchwright.kernel import LaunchwrightError

_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.IGNORECASE)

_TENANT: ContextVar[str | None] = ContextVar("launchwright.db.tenant", default=None)


def check_tenant_id(tenant_id: str) -> str:
    """``tenant_id`` in lower case. Raises ``db.tenant.invalid`` when it is not a UUID."""
    if not _UUID.fullmatch(tenant_id):
        raise LaunchwrightError(
            "db.tenant.invalid",
            f'Tenant id "{tenant_id}" is not a UUID.',
            context={"tenant_id": tenant_id},
        )
    return tenant_id.lower()


def missing_tenant(table: str | None = None) -> LaunchwrightError:
    """The error for a query on a tenant-scoped table, or a call that needs a tenant, with none."""
    where = f" for table {table}" if table else ""
    return LaunchwrightError(
        "db.tenant.missing",
        f"No tenant{where}. Pass the tenant id, or run in a job of a tenant or in"
        " as_tenant(tenant_id). A query without it would read every tenant.",
        context={"table": table} if table else {},
    )


def current_tenant() -> str | None:
    """The ambient tenant, or None."""
    return _TENANT.get()


def require_tenant() -> str:
    """The ambient tenant. Raises ``db.tenant.missing`` when there is none."""
    tenant_id = _TENANT.get()
    if tenant_id is None:
        raise missing_tenant()
    return tenant_id


@contextmanager
def as_tenant(tenant_id: str | None) -> Iterator[None]:
    """Makes ``tenant_id`` the ambient tenant of the block, also inside the block of another
    tenant. None gives a block with no tenant, for system work. Use it with ``with``, in async
    code too."""
    token = _TENANT.set(None if tenant_id is None else check_tenant_id(tenant_id))
    try:
        yield
    finally:
        _TENANT.reset(token)
