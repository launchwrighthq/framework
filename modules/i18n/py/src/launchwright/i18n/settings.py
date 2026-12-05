"""Settings section ``i18n`` of launchwright-i18n. The keys are those of the TS config."""

from typing import ClassVar, Literal

from launchwright.kernel import SectionModel
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel


class ExtraLocale(SectionModel):
    """A registry row that a project adds or replaces."""

    tag: str = Field(min_length=2)
    name: str = Field(min_length=1)
    endonym: str = Field(min_length=1)
    dir: Literal["ltr", "rtl"]


class I18nSettings(SectionModel):
    """``locales`` is required. ``defaultLocale`` is the first locale and ``sourceLocale`` the
    default locale when not set."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)
    ts_keys: ClassVar[frozenset[str]] = frozenset({"translateBatch"})

    locales: list[str] = Field(min_length=1)
    default_locale: str | None = None
    source_locale: str | None = None
    legacy: dict[str, str] = {}
    cookie: str = Field(default="lw_locale", min_length=1)
    messages_dir: str = Field(default="locales", min_length=1)
    extra_locales: list[ExtraLocale] = []
