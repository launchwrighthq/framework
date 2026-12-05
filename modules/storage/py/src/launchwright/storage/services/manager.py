"""The storage manager: drivers by name, plus the key templates and their presign rules."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any, ClassVar, Literal

from launchwright.kernel import DriverFactory, LaunchwrightError, Manager, ManagerConfig
from launchwright.storage.drivers.storage.bunny import BunnyStorageDriver
from launchwright.storage.drivers.storage.contract import StorageDriver, missing_capability
from launchwright.storage.drivers.storage.fake import FakeStorageDriver
from launchwright.storage.drivers.storage.local import LocalStorageDriver
from launchwright.storage.drivers.storage.s3 import S3StorageDriver
from launchwright.storage.settings import StorageSettings

from .keys import KeyTemplate, PresignRequest, check_presign, storage_key


@dataclass(frozen=True)
class PresignedRequest:
    """A presigned request that the rules of a template allowed."""

    key: str
    method: Literal["GET", "PUT"]
    url: str
    expires_in: int
    headers: Mapping[str, str] = field(default_factory=dict)


class StorageManager(Manager[StorageDriver]):
    """``driver(name)`` gives a driver; ``key()`` and ``presign()`` apply the templates."""

    kind = "storage"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "local": LocalStorageDriver,
        "s3": S3StorageDriver,
        "bunny": BunnyStorageDriver,
        "fake": FakeStorageDriver,
    }

    def __init__(self, settings: StorageSettings | Mapping[str, Any]) -> None:
        parsed = (
            settings
            if isinstance(settings, StorageSettings)
            else StorageSettings.model_validate(settings)
        )
        super().__init__(ManagerConfig(default=parsed.default, drivers=parsed.drivers))
        self.templates: dict[str, KeyTemplate] = dict(parsed.templates)

    def template(self, name: str) -> KeyTemplate:
        """The template of a name. Raise ``storage.template.unknown``."""
        found = self.templates.get(name)
        if found is None:
            raise LaunchwrightError(
                "storage.template.unknown",
                f"No storage key template '{name}' in config storage.templates",
                context={"template": name, "known": sorted(self.templates)},
            )
        return found

    def key(
        self, name: str, variables: Mapping[str, str | int], *, generation: int | None = None
    ) -> str:
        """The key of a named template. See ``storage_key``."""
        return storage_key(self.template(name), variables, generation=generation)

    def presign(
        self,
        name: str,
        variables: Mapping[str, str | int],
        *,
        method: Literal["GET", "PUT"],
        expires_in: int | None = None,
        content_type: str | None = None,
        content_length: int | None = None,
        generation: int | None = None,
        driver: str | None = None,
    ) -> PresignedRequest:
        """A presigned URL for a key of a named template, inside the rules of the template."""
        definition = self.template(name)
        key = storage_key(definition, variables, generation=generation)
        life = check_presign(
            definition, PresignRequest(method, expires_in, content_type, content_length)
        )
        chosen = self.driver(driver)
        if not chosen.supports("presign"):
            raise missing_capability(chosen.name, "presign")
        signed_type = content_type if method == "PUT" else None
        url = chosen.presign(key, method=method, expires_in=life, content_type=signed_type)
        headers = {"content-type": signed_type} if signed_type is not None else {}
        return PresignedRequest(key, method, url, life, headers)
