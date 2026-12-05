"""Settings section ``audit`` of launchwright-audit."""

from launchwright.kernel import SectionModel
from pydantic import ConfigDict, Field


class AuditSettings(SectionModel):
    """Section ``audit``, the same keys as the TS side, and ``table``.

    ``table`` is the physical name of the audit table. Set it when ``db.tables`` renames
    ``audit.log``. ``redact`` lists more keys to redact. ``allow`` lists the keys that the word
    rule of ``redact`` does not redact; they add to ``secrets.redact.allow``, and the words of
    ``secrets.redact.words`` apply too. ``maxLimit`` caps a page of ``query`` and ``exportMax``
    the rows of ``export_csv``.
    """

    model_config = ConfigDict(populate_by_name=True)

    table: str = Field(default="audit_log", min_length=1)
    redact: list[str] = Field(default_factory=list)
    allow: list[str] = Field(default_factory=list)
    max_limit: int = Field(default=200, alias="maxLimit", ge=1)
    export_max: int = Field(default=10_000, alias="exportMax", ge=1)
