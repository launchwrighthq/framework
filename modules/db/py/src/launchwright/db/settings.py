"""Settings section ``db`` of launchwright-db."""

from pydantic import BaseModel, ConfigDict, Field


class DbPythonSettings(BaseModel):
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


class DbSessionSettings(BaseModel):
    """Key ``db.session``: the server settings of each connection, the same keys as TS.

    ``None`` keeps the server default. The engines send them as ``-c`` options.
    """

    model_config = ConfigDict(populate_by_name=True)

    statement_timeout_ms: int | None = Field(default=None, alias="statementTimeoutMs", ge=0)
    lock_timeout_ms: int | None = Field(default=None, alias="lockTimeoutMs", ge=0)
    idle_in_transaction_timeout_ms: int | None = Field(
        default=None, alias="idleInTransactionTimeoutMs", ge=0
    )
    application_name: str | None = Field(
        default=None, alias="applicationName", pattern=r"^[A-Za-z0-9._:-]{1,63}$"
    )


class DbTestingSettings(BaseModel):
    """Key ``db.testing``. ``batchTemplate``: one transaction per migration file in the template."""

    model_config = ConfigDict(populate_by_name=True)

    batch_template: bool = Field(default=False, alias="batchTemplate")


class DbSettings(BaseModel):
    """The Postgres URL and engine options.

    The section is the same ``db`` section that the TS side reads. Python reads only the keys
    below and ignores the others (``driver``, ``adopt``). Python always uses Postgres.
    ``schema`` is the ``search_path`` of each connection, as on the TS side. Default ``public``.
    ``tables`` is the table map; Python reads only the name of the migration table from it.
    """

    model_config = ConfigDict(populate_by_name=True)

    url: str
    echo: bool = False
    pool_size: int = 5
    db_schema: str = Field(default="public", alias="schema", pattern=r"^[a-z_][a-z0-9_]{0,62}$")
    migrations: str | None = Field(default=None, min_length=1)
    tables: dict[str, dict[str, str]] = Field(default_factory=dict)
    session: DbSessionSettings = Field(default_factory=DbSessionSettings)
    python: DbPythonSettings = Field(default_factory=DbPythonSettings)
    testing: DbTestingSettings = Field(default_factory=DbTestingSettings)

    @property
    def migrations_table(self) -> str:
        """The table of applied migrations: key ``migrations`` of module ``db`` in the table map."""
        return self.tables.get("db", {}).get("migrations", "db_migrations")
