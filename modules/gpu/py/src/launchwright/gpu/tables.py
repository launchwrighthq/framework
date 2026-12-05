"""The tables of the gpu module: ``gpu.hosts``, ``gpu.cost_ledger`` and ``gpu.machine_strikes``.

Drizzle owns the schema: ``ts/src/schema.mts`` defines the same tables, and ``lw db migrate``
creates them. ``fixtures/schema/snapshot.json`` is the db module snapshot of the Drizzle tables;
``py/tests/test_schema.py`` checks these tables against it. A test may still create the tables
from ``metadata``. Money columns are bigint minor units with a separate currency column. Index
names follow the Drizzle default ``<table>_<columns>_index``.
"""

from __future__ import annotations

from dataclasses import dataclass

import sqlalchemy as sa


@dataclass(frozen=True)
class GpuTables:
    metadata: sa.MetaData
    hosts: sa.Table
    ledger: sa.Table
    strikes: sa.Table


def gpu_tables(
    hosts: str = "gpu_hosts",
    ledger: str = "gpu_cost_ledger",
    strikes: str = "gpu_machine_strikes",
) -> GpuTables:
    """The three tables under the given physical names."""
    metadata = sa.MetaData()
    tz = sa.DateTime(timezone=True)
    host_table = sa.Table(
        hosts,
        metadata,
        sa.Column("id", sa.Text, primary_key=True),
        sa.Column("label", sa.Text, nullable=False),
        sa.Column("pool", sa.Text, nullable=False),
        sa.Column("shape", sa.Text, nullable=False),
        sa.Column("provider", sa.Text, nullable=False),
        sa.Column("trust", sa.Text, nullable=False),
        sa.Column("price_minor", sa.BigInteger, nullable=False),
        sa.Column("currency", sa.CHAR(3), nullable=False),
        sa.Column("token_digest", sa.Text, nullable=False),
        sa.Column("services", sa.JSON, nullable=False),
        sa.Column("state", sa.Text, nullable=False),
        sa.Column("machine_id", sa.Text),
        sa.Column("created_at", tz, nullable=False),
        sa.Column("registered_at", tz),
        sa.Column("last_beat_at", tz),
        sa.Column("last_work_at", tz),
        sa.Column("busy", sa.Integer, nullable=False, server_default="0"),
        sa.Column("drain", sa.Boolean, nullable=False, server_default=sa.false()),
        sa.Column("released_at", tz),
        sa.Column("release_reason", sa.Text),
        sa.Column("base", sa.Text),
        sa.Column("code", sa.Text),
        sa.Column("release", sa.Text),
        sa.Column("vram_total_mb", sa.Integer),
        sa.Column("vram_free_mb", sa.Integer),
        sa.Column("service_states", sa.JSON),
        sa.Column("provider_machine", sa.Text),
        sa.Column("provider_owner", sa.Text),
        sa.Column("ready_at", tz),
        sa.Index(f"{hosts}_state_index", "state"),
    )
    ledger_table = sa.Table(
        ledger,
        metadata,
        sa.Column("id", sa.Text, primary_key=True),
        sa.Column("at", tz, nullable=False),
        sa.Column("kind", sa.Text, nullable=False),
        sa.Column("host_id", sa.Text, nullable=False),
        sa.Column("provider", sa.Text, nullable=False),
        sa.Column("shape", sa.Text, nullable=False),
        sa.Column("pool", sa.Text, nullable=False),
        sa.Column("service", sa.Text),
        sa.Column("ref", sa.Text),
        sa.Column("seconds", sa.Double, nullable=False),
        sa.Column("amount_minor", sa.BigInteger, nullable=False),
        sa.Column("currency", sa.CHAR(3), nullable=False),
        sa.Index(f"{ledger}_at_index", "at"),
    )
    strike_table = sa.Table(
        strikes,
        metadata,
        sa.Column("id", sa.Text, primary_key=True),
        sa.Column("provider", sa.Text, nullable=False),
        sa.Column("machine", sa.Text, nullable=False),
        sa.Column("owner", sa.Text),
        sa.Column("reason", sa.Text, nullable=False),
        sa.Column("note", sa.Text),
        sa.Column("at", tz, nullable=False),
        sa.Column("cleared_at", tz),
        sa.Index(f"{strikes}_provider_machine_index", "provider", "machine"),
    )
    return GpuTables(metadata, host_table, ledger_table, strike_table)
