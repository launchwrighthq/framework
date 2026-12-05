"""The LoRA catalog in Python, on the table of the TS schema (``ts/src/schema.mts``).

A read in tenant T selects ``tenant_id IN (T, SYSTEM_TENANT_ID)``: the rows of T and the system
rows. Python is worker code: it does not check ``rbac`` leaves. A worker registers the LoRAs that
it trained, always as ``pending``. Review stays on the TS side, where the actor is known.
"""

from __future__ import annotations

import builtins
import re
import uuid
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal, get_args

import sqlalchemy as sa
from launchwright.db import page_window, session
from launchwright.kernel import LaunchwrightError, uuid7
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine, AsyncSession

#: The tenant id of the system LoRAs: the max UUID. Every tenant reads these rows.
SYSTEM_TENANT_ID = "ffffffff-ffff-ffff-ffff-ffffffffffff"
#: The ``owner_id`` of a system row.
SYSTEM_OWNER = "system"
DEFAULT_TABLE = "lora_loras"
DEFAULT_LIMIT = 50

OwnerKind = Literal["system", "tenant", "user"]
ReviewStatus = Literal["pending", "approved", "rejected"]
OWNER_KINDS: tuple[str, ...] = get_args(OwnerKind)
REVIEW_STATUSES: tuple[str, ...] = get_args(ReviewStatus)

SLUG = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$")
SHA256 = re.compile(r"^[0-9a-f]{64}$")
#: Attempts of an insert with the next version, when a parallel insert takes the same version.
VERSION_ATTEMPTS = 3


def _pg_name(name: str) -> str:
    """A name cut to 63 characters, as Postgres cuts the names that ``lw db diff`` writes."""
    return name[:63]


def lora_table(name: str = DEFAULT_TABLE, metadata: sa.MetaData | None = None) -> sa.Table:
    """The catalog table with the columns, the unique key and the indexes of the TS schema,
    under the names that ``lw db diff`` gives them."""
    return sa.Table(
        name,
        metadata if metadata is not None else sa.MetaData(),
        sa.Column("id", postgresql.UUID(as_uuid=False), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column("owner_kind", sa.Text, nullable=False),
        sa.Column("owner_id", sa.Text, nullable=False),
        sa.Column("name", sa.Text, nullable=False),
        sa.Column("version", sa.Integer, nullable=False),
        sa.Column("base_model", sa.Text, nullable=False),
        sa.Column("trigger_words", postgresql.JSONB, nullable=False),
        sa.Column("sha256", sa.Text, nullable=False),
        sa.Column("size_bytes", sa.BigInteger, nullable=False),
        sa.Column("storage_key", sa.Text, nullable=False),
        sa.Column("trainer", sa.Text, nullable=True),
        sa.Column("meta", postgresql.JSONB(none_as_null=True), nullable=True),
        sa.Column("review_status", sa.Text, nullable=False, server_default="pending"),
        sa.Column("reviewed_by", sa.Text, nullable=True),
        sa.Column("review_reason", sa.Text, nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by", sa.Text, nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "owner_kind",
            "owner_id",
            "name",
            "version",
            name=_pg_name(f"{name}_tenant_id_owner_kind_owner_id_name_version_unique"),
        ),
        sa.Index(_pg_name(f"{name}_tenant_id_index"), "tenant_id"),
        sa.Index(
            _pg_name(f"{name}_tenant_id_base_model_review_status_index"),
            "tenant_id",
            "base_model",
            "review_status",
        ),
    )


@dataclass(frozen=True)
class LoraRecord:
    """One catalog row. The fields are the snake_case columns."""

    id: str
    tenant_id: str
    owner_kind: OwnerKind
    owner_id: str
    name: str
    version: int
    base_model: str
    trigger_words: tuple[str, ...]
    sha256: str
    size_bytes: int
    storage_key: str
    trainer: str | None
    meta: Mapping[str, Any] | None
    review_status: ReviewStatus
    reviewed_by: str | None
    review_reason: str | None
    reviewed_at: datetime | None
    created_by: str
    created_at: datetime
    updated_at: datetime

    @property
    def is_system(self) -> bool:
        return self.owner_kind == "system"

    @property
    def approved(self) -> bool:
        return self.review_status == "approved"


def _uuid(value: str, field: str) -> str:
    try:
        return str(uuid.UUID(value))
    except (ValueError, TypeError, AttributeError) as error:
        raise LaunchwrightError(
            "lora.tenant.invalid", f'{field} "{value}" is not a UUID', context={"field": field}
        ) from error


def _invalid(field: str, message: str, value: Any = None) -> LaunchwrightError:
    return LaunchwrightError(
        "lora.register.invalid",
        message,
        context={"field": field, **({} if value is None else {"value": value})},
    )


def _record(row: Mapping[Any, Any]) -> LoraRecord:
    values = dict(row)
    values["trigger_words"] = tuple(values["trigger_words"] or ())
    values["id"] = str(values["id"])
    values["tenant_id"] = str(values["tenant_id"])
    return LoraRecord(**values)


def _is_unique_violation(error: IntegrityError) -> bool:
    return getattr(error.orig, "sqlstate", None) == "23505"


@dataclass(frozen=True)
class LoraRegistration:
    """One LoRA for ``LoraCatalog.register``.

    ``owner_kind`` ``system`` stores the row under ``SYSTEM_TENANT_ID`` with owner id ``system``;
    ``tenant_id`` is ignored then. ``tenant`` takes the tenant id as owner id. ``user`` needs
    ``owner_id``. Without ``version``, the row gets the next version of the owner and name.
    """

    tenant_id: str
    owner_kind: OwnerKind
    name: str
    base_model: str
    sha256: str
    size_bytes: int
    storage_key: str
    created_by: str
    owner_id: str | None = None
    trigger_words: Sequence[str] = ()
    trainer: str | None = None
    meta: Mapping[str, Any] | None = None
    version: int | None = None


type _Executor = AsyncConnection | AsyncSession


class LoraCatalog:
    """Reads and registers catalog rows on an ``AsyncEngine``."""

    def __init__(
        self,
        engine: AsyncEngine,
        table: str = DEFAULT_TABLE,
        max_limit: int = 200,
        *,
        default_limit: int = DEFAULT_LIMIT,
        version_attempts: int = VERSION_ATTEMPTS,
    ) -> None:
        """``default_limit`` and ``version_attempts`` are the settings ``lora.defaultLimit`` and
        ``lora.versionAttempts``."""
        self.engine = engine
        self.table = lora_table(table)
        self.max_limit = max_limit
        self.default_limit = default_limit
        self.version_attempts = version_attempts

    def _visible(self, tenant_id: str, include_system: bool = True) -> sa.ColumnElement[bool]:
        tenant = _uuid(tenant_id, "tenant_id")
        column = self.table.c.tenant_id
        return column.in_([tenant, SYSTEM_TENANT_ID]) if include_system else column == tenant

    async def _insert(self, insert: sa.Insert, conn: _Executor | None) -> Mapping[Any, Any]:
        """Run ``insert`` in a savepoint of ``conn``, or in a session of its own."""
        if conn is None:
            async with session(self.engine) as s:
                return (await s.execute(insert)).mappings().one()
        async with conn.begin_nested():
            return (await conn.execute(insert)).mappings().one()

    async def list(
        self,
        tenant_id: str,
        *,
        base_model: str | None = None,
        review_status: ReviewStatus | None = None,
        owner_kind: OwnerKind | None = None,
        owner_id: str | None = None,
        name: str | None = None,
        include_system: bool = True,
        limit: int | None = None,
        offset: int = 0,
    ) -> list[LoraRecord]:
        """The rows of the tenant and the system rows, newest first. ``limit`` defaults to
        ``default_limit``, or to ``max_limit`` when that is smaller."""
        size = min(self.default_limit, self.max_limit) if limit is None else limit
        limit = page_window(1, size, max_size=self.max_limit).limit
        if offset < 0:
            raise LaunchwrightError(
                "lora.list.offset",
                "the LoRA page offset must be 0 or more",
                context={"offset": offset},
            )
        if review_status is not None and review_status not in REVIEW_STATUSES:
            raise LaunchwrightError(
                "lora.list.status",
                f"a LoRA review status is one of {', '.join(REVIEW_STATUSES)}",
                context={"reviewStatus": review_status},
            )
        t = self.table.c
        conditions: list[sa.ColumnElement[bool]] = [self._visible(tenant_id, include_system)]
        for column, value in (
            (t.base_model, base_model),
            (t.review_status, review_status),
            (t.owner_kind, owner_kind),
            (t.owner_id, owner_id),
            (t.name, name),
        ):
            if value is not None:
                conditions.append(column == value)
        query = (
            sa.select(self.table)
            .where(*conditions)
            .order_by(t.created_at.desc(), t.id.desc())
            .limit(limit)
            .offset(offset)
        )
        async with self.engine.connect() as conn:
            rows = (await conn.execute(query)).mappings().all()
        return [_record(row) for row in rows]

    async def get(self, tenant_id: str, lora_id: str) -> LoraRecord | None:
        """One row of the tenant or of the system catalog. None for another tenant's id."""
        try:
            uuid.UUID(lora_id)
        except (ValueError, TypeError, AttributeError):
            return None
        query = sa.select(self.table).where(self._visible(tenant_id), self.table.c.id == lora_id)
        async with self.engine.connect() as conn:
            row = (await conn.execute(query)).mappings().first()
        return _record(row) if row is not None else None

    async def usable(self, tenant_id: str, base_model: str) -> builtins.list[LoraRecord]:
        """The approved rows for one base model that a generation in the tenant can load."""
        return await self.list(
            tenant_id, base_model=base_model, review_status="approved", limit=self.max_limit
        )

    async def register(
        self, entry: LoraRegistration, *, conn: _Executor | None = None
    ) -> LoraRecord:
        """Insert one ``pending`` row and return it. With ``conn``, the row joins the open
        transaction of the caller; each insert attempt runs in a savepoint.

        Raise ``lora.register.invalid`` or ``lora.version.exists``.
        """
        tenant_id, owner_kind, owner_id = entry.tenant_id, entry.owner_kind, entry.owner_id
        name, base_model, sha256 = entry.name, entry.base_model, entry.sha256
        size_bytes, storage_key, version = entry.size_bytes, entry.storage_key, entry.version
        words = tuple(entry.trigger_words)
        if owner_kind not in OWNER_KINDS:
            raise _invalid(
                "owner_kind", f"a LoRA owner kind is one of {', '.join(OWNER_KINDS)}", owner_kind
            )
        if not SLUG.match(name):
            raise _invalid("name", f"a LoRA name matches {SLUG.pattern}", name)
        if not SLUG.match(base_model):
            raise _invalid("base_model", f"a base-model key matches {SLUG.pattern}", base_model)
        if not SHA256.match(sha256):
            raise _invalid("sha256", "a sha256 has 64 lower-case hex digits", sha256)
        if size_bytes < 1:
            raise _invalid("size_bytes", "a LoRA size is 1 byte or more", size_bytes)
        if not storage_key:
            raise _invalid("storage_key", "a LoRA needs a storage key")
        if version is not None and version < 1:
            raise _invalid("version", "a LoRA version is 1 or more", version)
        if any(not word.strip() for word in words):
            raise _invalid("trigger_words", "trigger words are non-empty strings")
        if owner_kind == "system":
            tenant, owner = SYSTEM_TENANT_ID, SYSTEM_OWNER
        else:
            tenant = _uuid(tenant_id, "tenant_id")
            owner = tenant if owner_kind == "tenant" else (owner_id or "")
            if not owner:
                raise _invalid("owner_id", "a user LoRA needs the user id as owner_id")
        t = self.table.c
        same = sa.and_(
            t.tenant_id == tenant, t.owner_kind == owner_kind, t.owner_id == owner, t.name == name
        )
        next_version = (
            sa.select(sa.func.coalesce(sa.func.max(t.version), 0) + 1).where(same).scalar_subquery()
        )
        values: dict[str, Any] = {
            "tenant_id": tenant,
            "owner_kind": owner_kind,
            "owner_id": owner,
            "name": name,
            "base_model": base_model,
            "trigger_words": list(words),
            "sha256": sha256,
            "size_bytes": size_bytes,
            "storage_key": storage_key,
            "trainer": entry.trainer,
            "meta": dict(entry.meta) if entry.meta is not None else None,
            "review_status": "pending",
            "created_by": entry.created_by,
        }
        attempts = self.version_attempts if version is None else 1
        for attempt in range(1, attempts + 1):
            insert = (
                sa.insert(self.table)
                .values(
                    id=uuid7(), version=version if version is not None else next_version, **values
                )
                .returning(*self.table.c)
            )
            try:
                return _record(await self._insert(insert, conn))
            except IntegrityError as error:
                if not _is_unique_violation(error):
                    raise LaunchwrightError(
                        "lora.register.failed",
                        f'the insert of LoRA "{name}" failed: {error.orig}',
                        context={"name": name},
                    ) from error
                if attempt < attempts:
                    continue
                raise LaunchwrightError(
                    "lora.version.exists",
                    f'LoRA "{name}" of this owner already has '
                    + ("the next version" if version is None else f"version {version}"),
                    context={
                        "name": name,
                        "ownerKind": owner_kind,
                        "ownerId": owner,
                        "version": version,
                    },
                ) from error
        raise LaunchwrightError(
            "lora.register.failed",
            f'the insert of LoRA "{name}" gave no row',
            context={"name": name},
        )
