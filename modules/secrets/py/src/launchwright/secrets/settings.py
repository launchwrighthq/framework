"""Settings section ``secrets`` of launchwright-secrets."""

from typing import Annotated, Any

from launchwright.kernel import ManagerConfig, SectionModel
from pydantic import ConfigDict, Field, StringConstraints

EnvKeyName = Annotated[str, StringConstraints(pattern=r"^[A-Z_][A-Z0-9_]*$")]

#: The rows of each fetch of ``lw secrets reseal``: the default of ``secrets.resealBatchSize``.
DEFAULT_BATCH_SIZE = 1000


class SealedSettings(SectionModel):
    """The keys of the sealed box.

    ``key`` (32 bytes as base64) has the key id ``default``. ``keys`` maps more key ids to env key
    names, for example ``{"k2026": "SEAL_KEY_2026"}``, and each env value is 32 bytes as base64.
    ``current`` is the key id that seals, and ``deriveKey`` the one that ``derive`` uses. Without
    them, the id is the only key, else ``default``. The index key must differ from every key.
    Without ``indexKey``, the box boots and ``blind_index`` raises ``secrets.sealed.no_index``.
    """

    model_config = ConfigDict(populate_by_name=True)

    key: str | None = Field(default=None, min_length=1)
    index_key: str | None = Field(default=None, alias="indexKey", min_length=1)
    keys: dict[str, EnvKeyName] = Field(default_factory=dict)
    current: str | None = Field(default=None, min_length=1)
    derive_key: str | None = Field(default=None, alias="deriveKey", min_length=1)


class RedactSettings(SectionModel):
    """The project lists of every redaction, the same keys as the TS side.

    ``words`` adds terms to the word rule; ``allow`` names whole keys that it leaves out.
    """

    words: list[Annotated[str, StringConstraints(min_length=1)]] = Field(default_factory=list)
    allow: list[Annotated[str, StringConstraints(min_length=1)]] = Field(default_factory=list)


class SecretsSettings(ManagerConfig, SectionModel):
    """Section ``secrets``. ``default`` names the store driver and ``drivers`` holds the config
    of each driver by name, as on the TS side. ``sealed`` and ``redact`` are as above.
    ``reseal_batch_size`` is the rows of each fetch of ``lw secrets reseal`` without
    ``--batch-size``."""

    model_config = ConfigDict(populate_by_name=True)
    ts_keys = frozenset({"columns", "legacy", "resealTimeoutMs"})

    default: str = "file"
    drivers: dict[str, dict[str, Any]] = Field(default_factory=dict)
    sealed: SealedSettings | None = None
    redact: RedactSettings = Field(default_factory=RedactSettings)
    reseal_batch_size: int = Field(default=DEFAULT_BATCH_SIZE, alias="resealBatchSize", gt=0)
