"""A snapshot with one soft-delete table and personal columns, as `lw db schema` writes it."""

from typing import Any


def members_snapshot(name: str) -> dict[str, Any]:
    """The snapshot of ``club.members`` under the physical name ``name``."""

    def column(key: str, sql: str, type_: str, **extra: Any) -> dict[str, Any]:
        base = {
            "key": key,
            "name": sql,
            "type": type_,
            "notNull": True,
            "primaryKey": False,
            "unique": False,
            "default": None,
        }
        return {**base, **extra}

    return {
        "version": 1,
        "dialect": "postgresql",
        "tables": [
            {
                "module": "club",
                "key": "members",
                "identifier": "club_members",
                "name": name,
                "tenantScoped": True,
                "softDelete": True,
                "columns": [
                    column("id", "id", "uuid", primaryKey=True, default="gen_random_uuid()"),
                    column("tenantId", "tenant_id", "uuid"),
                    column("email", "email", "text", personal="hash"),
                    column("phone", "phone", "text", notNull=False, personal="null"),
                    column("extra", "extra", "jsonb", personal="json-null"),
                    column("deletedAt", "deleted_at", "timestamp with time zone", notNull=False),
                ],
                "primaryKey": [],
                "indexes": [
                    {
                        "name": f"{name}_tenant_email",
                        "columns": ["tenant_id", "email"],
                        "unique": True,
                        "where": '"deleted_at" is null',
                    }
                ],
                "uniques": [],
                "foreignKeys": [],
            }
        ],
    }
