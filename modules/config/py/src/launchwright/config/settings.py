"""Settings section ``config`` of launchwright-config."""

from launchwright.kernel import SectionModel
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel


class ConfigSettings(SectionModel):
    """Where the reader finds the registry and the rows.

    The keys are the ones of the TS section, in camel case, and the snake case names work too.
    ``document`` is the file that ``lw config export`` writes, with the default of the TS section.
    ``machine_id`` defaults to the host name. ``environment`` is
    the id of the ``environment`` rows and defaults to the environment of the env file, for example
    ``production`` for ``.env.production``. ``table`` is the
    physical name of the override table. ``refresh_ms`` is the interval refresh, as in TS; 0
    turns it off. ``refresh_seconds``, when set, wins over it. ``listen`` opens
    ``LISTEN <channel>``. ``audit_table`` is the physical name of the audit
    table. ``channel`` is the NOTIFY channel of a write. ``scopes`` names the custom scopes, first
    one first, for example ``["account", "group"]``. ``precedence`` orders every scope, the winner
    first, for example ``["account", "group", "machine", "global"]``. Its names other than
    ``global``, ``environment``, ``tenant`` and ``machine`` are the custom scopes.
    """

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)
    ts_keys = frozenset({"pythonKeys", "pythonPath"})

    document: str = "contracts/config.json"
    machine_id: str | None = None
    environment: str | None = Field(default=None, min_length=1)
    table: str = "config_overrides"
    audit_table: str = "config_audit"
    channel: str = "lw_config"
    listen: bool = True
    scopes: list[str] = Field(default_factory=list)
    precedence: list[str] | None = None
    refresh_ms: int = Field(default=30000, ge=0)
    refresh_seconds: float | None = Field(default=None, ge=0)

    @property
    def interval_seconds(self) -> float:
        """The interval refresh in seconds. 0 turns it off."""
        return self.refresh_ms / 1000 if self.refresh_seconds is None else self.refresh_seconds
