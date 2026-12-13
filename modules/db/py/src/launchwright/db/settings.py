"""Settings section ``db`` of launchwright-db."""

from launchwright.db.services.soft_delete import PURGE_CHUNK
from launchwright.kernel import SectionModel
from pydantic import ConfigDict, Field


class DbPythonSettings(SectionModel):
    """Key ``db.python``: the Python side of the schema.

    ``sessionClass`` is the dotted path of the sync session class. Default ``orm.Session``.
    ``tables`` is the path of the ``tables.py`` that ``lw db tables`` writes. Python does not
    read it. ``checkMigrations`` makes ``DbProvider.boot`` fail while a migration is pending.
    """

    model_config = ConfigDict(populate_by_name=True)

    session_class: str | None = Field(
        default=None, alias="sessionClass", pattern=r"^[A-Za-z_][\w]*(\.[A-Za-z_][\w]*)+$"
    )
    tables: str | None = Field(default=None, min_length=1)
    check_migrations: bool = Field(default=False, alias="checkMigrations")


class DbSessionSettings(SectionModel):
    """Key ``db.session``: the server settings of each connection, with the keys and defaults of TS.

    ``None`` keeps the server default, and 0 turns a timeout off. The engines send them as ``-c``
    options.
    """

    model_config = ConfigDict(populate_by_name=True)

    statement_timeout_ms: int | None = Field(default=30_000, alias="statementTimeoutMs", ge=0)
    lock_timeout_ms: int | None = Field(default=None, alias="lockTimeoutMs", ge=0)
    idle_in_transaction_timeout_ms: int | None = Field(
        default=60_000, alias="idleInTransactionTimeoutMs", ge=0
    )
    application_name: str | None = Field(
        default=None, alias="applicationName", pattern=r"^[A-Za-z0-9._:-]{1,63}$"
    )


class DbPoolSettings(SectionModel):
    """Key ``db.pool``. Python reads only ``connectTimeoutMs``, the connect bound of TS."""

    model_config = ConfigDict(populate_by_name=True)

    ts_keys = frozenset({"max", "min", "idleTimeoutMs", "keepAlive", "keepAliveDelayMs"})

    connect_timeout_ms: int = Field(default=5_000, alias="connectTimeoutMs", gt=0)


class DbTestingSettings(SectionModel):
    """Key ``db.testing``. ``batchTemplate``: one transaction per migration file in the template."""

    model_config = ConfigDict(populate_by_name=True)

    batch_template: bool = Field(default=False, alias="batchTemplate")


class DbSettings(SectionModel):
    """The Postgres URL and engine options.

    The section is the same ``db`` section that the TS side reads. Python reads only the keys
    below and ignores the others (``driver``, ``adopt``). Python always uses Postgres.
    ``schema`` is the ``search_path`` of each connection, as on the TS side. Default ``public``.
    ``tables`` is the table map; Python reads only the name of the migration table from it.
    ``deleteChunk`` is the ``chunk`` that a caller of ``purge_soft_deleted`` passes.
    """

    model_config = ConfigDict(populate_by_name=True)
    ts_keys = frozenset(
        {
            "adopt",
            "dataDir",
            "defaultTenant",
            "driver",
            "renameBy",
            "renderTimeoutMs",
            "softDelete",
            "ssl",
            "toolTimeoutMs",
        }
    )

    url: str
    echo: bool = False
    pool_size: int = 5
    db_schema: str = Field(default="public", alias="schema", pattern=r"^[a-z_][a-z0-9_]{0,62}$")
    migrations: str | None = Field(default=None, min_length=1)
    tables: dict[str, dict[str, str]] = Field(default_factory=dict)
    session: DbSessionSettings = Field(default_factory=DbSessionSettings)
    pool: DbPoolSettings = Field(default_factory=DbPoolSettings)
    python: DbPythonSettings = Field(default_factory=DbPythonSettings)
    testing: DbTestingSettings = Field(default_factory=DbTestingSettings)
    delete_chunk: int = Field(default=PURGE_CHUNK, alias="deleteChunk", gt=0)

    @property
    def migrations_table(self) -> str:
        """The table of applied migrations: key ``migrations`` of module ``db`` in the table map."""
        return self.tables.get("db", {}).get("migrations", "db_migrations")
