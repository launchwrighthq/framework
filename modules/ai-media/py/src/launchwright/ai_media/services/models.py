"""Model choice as data: the model table and the tts registry keyed ``(language, engine)``.

A table in TOML::

    [stt.default]
    driver = "faster-whisper"
    model = "large-v3"

    [tts.studio]
    driver = "elevenlabs"
    model = "eleven_multilingual_v2"
    languages = ["en", "fr"]
    voice = "21m00Tcm4TlvDq8ikWAM"

A role names a driver of its kind, a model and options. For ``tts`` the role name is the
engine name, and ``languages`` limits the engine to some languages.
"""

from __future__ import annotations

import tomllib
from collections.abc import Iterable, Iterator, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from launchwright.ai_media.settings import MODEL_KINDS, ModelsSettings
from launchwright.kernel import LaunchwrightError
from pydantic import ValidationError


@dataclass(frozen=True)
class ModelChoice:
    """One role of the table."""

    kind: str
    role: str
    driver: str
    model: str | None = None
    languages: tuple[str, ...] = ()
    options: Mapping[str, Any] = field(default_factory=dict)


class ModelTable:
    """The roles of each kind, in table order. ``get`` raises ``ai-media.model.unknown``."""

    def __init__(self, choices: Iterable[ModelChoice] = ()) -> None:
        self._roles: dict[str, dict[str, ModelChoice]] = {kind: {} for kind in MODEL_KINDS}
        for choice in choices:
            self.add(choice)

    @classmethod
    def from_settings(cls, models: ModelsSettings) -> ModelTable:
        table = cls()
        for kind in MODEL_KINDS:
            for role, entry in getattr(models, kind).items():
                table.add(
                    ModelChoice(
                        kind=kind,
                        role=role,
                        driver=entry.driver,
                        model=entry.model,
                        languages=tuple(entry.languages),
                        options=dict(entry.model_extra or {}),
                    )
                )
        return table

    @classmethod
    def from_mapping(cls, data: Mapping[str, Any], *, source: str = "models") -> ModelTable:
        """Validate a mapping of the TOML shape. Raise ``ai-media.models.invalid``."""
        try:
            return cls.from_settings(ModelsSettings.model_validate(dict(data)))
        except ValidationError as e:
            first = e.errors(include_input=False, include_url=False)[0]
            path = ".".join(str(part) for part in first["loc"])
            raise LaunchwrightError(
                "ai-media.models.invalid",
                f"model table {source}: {path}: {first['msg']}",
                context={"source": source, "path": path},
            ) from e

    @classmethod
    def load(cls, path: str | Path) -> ModelTable:
        """Read a TOML model table. Raise ``ai-media.models.invalid``."""
        file = Path(path)
        try:
            data = tomllib.loads(file.read_text(encoding="utf-8"))
        except (OSError, tomllib.TOMLDecodeError) as e:
            raise LaunchwrightError(
                "ai-media.models.invalid",
                f"Cannot read the model table '{file}': {e}",
                context={"source": str(file)},
            ) from e
        return cls.from_mapping(data, source=str(file))

    def add(self, choice: ModelChoice) -> None:
        """Add a role, or replace the role of the same kind and name."""
        if choice.kind not in self._roles:
            raise LaunchwrightError(
                "ai-media.models.invalid",
                f"The model table has no kind '{choice.kind}'",
                context={"kind": choice.kind, "known": list(MODEL_KINDS)},
            )
        self._roles[choice.kind][choice.role] = choice

    def merged(self, other: ModelTable) -> ModelTable:
        """A table with the roles of both. A role of ``other`` replaces a role of this table."""
        return ModelTable([*self, *other])

    def find(self, kind: str, role: str = "default") -> ModelChoice | None:
        return self._roles.get(kind, {}).get(role)

    def get(self, kind: str, role: str = "default") -> ModelChoice:
        found = self.find(kind, role)
        if found is None:
            raise LaunchwrightError(
                "ai-media.model.unknown",
                f"The model table has no role '{kind}.{role}'",
                context={"kind": kind, "role": role, "known": sorted(self._roles.get(kind, {}))},
            )
        return found

    def entries(self, kind: str) -> tuple[ModelChoice, ...]:
        return tuple(self._roles.get(kind, {}).values())

    def __iter__(self) -> Iterator[ModelChoice]:
        for roles in self._roles.values():
            yield from roles.values()


def _primary(language: str) -> str:
    return language.lower().replace("_", "-").split("-", 1)[0]


class TtsRegistry:
    """The tts engines keyed ``(language, engine)``. An engine without languages takes any one.

    ``resolve(language)`` prefers an engine that names the language to an engine for any
    language. Table order decides between two of the same sort. ``fr-FR`` matches ``fr``.
    """

    def __init__(self, choices: Iterable[ModelChoice] = ()) -> None:
        self._engines: dict[str, ModelChoice] = {}
        for choice in choices:
            self.register(choice)

    def register(self, choice: ModelChoice) -> None:
        """Add an engine, or replace the engine of the same name."""
        self._engines[choice.role] = choice

    def pairs(self) -> list[tuple[str, str]]:
        """Every ``(language, engine)`` key. ``*`` is the language of an engine for any one."""
        return [
            (language.lower(), name)
            for name, choice in self._engines.items()
            for language in (choice.languages or ("*",))
        ]

    def __bool__(self) -> bool:
        return bool(self._engines)

    def _takes(self, choice: ModelChoice, language: str) -> bool:
        if not choice.languages:
            return True
        wanted = language.lower().replace("_", "-")
        names = [lang.lower().replace("_", "-") for lang in choice.languages]
        return wanted in names or _primary(wanted) in names

    def resolve(self, language: str, engine: str | None = None) -> ModelChoice:
        """The engine for a language. Raise ``ai-media.tts.no_engine``."""
        if engine is not None:
            found = self._engines.get(engine)
            if found is not None and self._takes(found, language):
                return found
        else:
            specific = [c for c in self._engines.values() if c.languages]
            for choice in [*specific, *(c for c in self._engines.values() if not c.languages)]:
                if self._takes(choice, language):
                    return choice
        raise LaunchwrightError(
            "ai-media.tts.no_engine",
            f"No tts engine for language '{language}'"
            + (f" with the name '{engine}'" if engine else ""),
            context={"language": language, "engine": engine, "pairs": self.pairs()},
        )
