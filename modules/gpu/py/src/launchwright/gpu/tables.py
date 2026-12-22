"""The tables of the gpu module: hosts, cost ledger, machine strikes, fleet state, limit events.

Drizzle owns the schema: ``ts/src/schema.mts`` defines the same tables, and ``lw db migrate``
creates them. ``fixtures/schema/snapshot.json`` is the db module snapshot of the Drizzle tables;
``py/tests/unit/test_tables.py`` checks these tables against it. A test may still create the tables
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
    fleet_state: sa.Table
    limit_events: sa.Table


_TZ = sa.DateTime(timezone=True)


def _host_table(metadata: sa.MetaData, hosts: str) -> sa.Table:
    return sa.Table(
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
        sa.Column("created_at", _TZ, nullable=False),
        sa.Column("registered_at", _TZ),
        sa.Column("last_beat_at", _TZ),
        sa.Column("last_work_at", _TZ),
        sa.Column("busy", sa.Integer, nullable=False, server_default="0"),
        sa.Column("drain", sa.Boolean, nullable=False, server_default=sa.false()),
        sa.Column("released_at", _TZ),
        sa.Column("release_reason", sa.Text),
        sa.Column("base", sa.Text),
        sa.Column("code", sa.Text),
        sa.Column("release", sa.Text),
        sa.Column("vram_total_mb", sa.Integer),
        sa.Column("vram_free_mb", sa.Integer),
        sa.Column("service_states", sa.JSON),
        sa.Column("provider_machine", sa.Text),
        sa.Column("provider_owner", sa.Text),
        sa.Column("ready_at", _TZ),
        sa.Column("environment", sa.Text),
        sa.Column("group", sa.Text),
        sa.Column("card", sa.Text),
        sa.Column("gpus", sa.Integer),
        sa.Column("purpose", sa.Text),
        sa.Column("stop_at", _TZ),
        sa.Column("agent", sa.Text),
        sa.Index(f"{hosts}_state_index", "state"),
        sa.Index(f"{hosts}_environment_released_at_index", "environment", "released_at"),
    )


def _ledger_table(metadata: sa.MetaData, ledger: str) -> sa.Table:
    return sa.Table(
        ledger,
        metadata,
        sa.Column("id", sa.Text, primary_key=True),
        sa.Column("at", _TZ, nullable=False),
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
        sa.Column("environment", sa.Text),
        sa.Column("group", sa.Text),
        sa.Column("card", sa.Text),
        sa.Index(f"{ledger}_at_index", "at"),
    )


def _strike_table(metadata: sa.MetaData, strikes: str) -> sa.Table:
    return sa.Table(
        strikes,
        metadata,
        sa.Column("id", sa.Text, primary_key=True),
        sa.Column("provider", sa.Text, nullable=False),
        sa.Column("machine", sa.Text, nullable=False),
        sa.Column("owner", sa.Text),
        sa.Column("reason", sa.Text, nullable=False),
        sa.Column("note", sa.Text),
        sa.Column("at", _TZ, nullable=False),
        sa.Column("cleared_at", _TZ),
        sa.Index(f"{strikes}_provider_machine_index", "provider", "machine"),
    )


def _state_table(metadata: sa.MetaData, fleet_state: str) -> sa.Table:
    return sa.Table(
        fleet_state,
        metadata,
        sa.Column("environment", sa.Text, primary_key=True),
        sa.Column("at", _TZ, nullable=False),
        sa.Column("jobs_table", sa.Text),
        sa.Column("state", sa.JSON, nullable=False),
    )


def _limit_table(metadata: sa.MetaData, limit_events: str) -> sa.Table:
    return sa.Table(
        limit_events,
        metadata,
        sa.Column("environment", sa.Text, primary_key=True),
        sa.Column("day", sa.Text, primary_key=True),
        sa.Column("level", sa.Text, primary_key=True),
        sa.Column("name", sa.Text, primary_key=True),
        sa.Column("kind", sa.Text, primary_key=True),
        sa.Column("at", _TZ, nullable=False),
    )


def gpu_tables(
    hosts: str = "gpu_hosts",
    ledger: str = "gpu_cost_ledger",
    strikes: str = "gpu_machine_strikes",
    *,
    fleet_state: str = "gpu_fleet_state",
    limit_events: str = "gpu_limit_events",
) -> GpuTables:
    """The five tables under the given physical names."""
    metadata = sa.MetaData()
    return GpuTables(
        metadata,
        _host_table(metadata, hosts),
        _ledger_table(metadata, ledger),
        _strike_table(metadata, strikes),
        _state_table(metadata, fleet_state),
        _limit_table(metadata, limit_events),
    )
