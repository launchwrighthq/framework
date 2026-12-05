"""The ``file`` store driver: dotenv files by path."""

from pathlib import Path
from typing import Annotated, Any

from launchwright.kernel import BaseDriver, LaunchwrightError
from launchwright.secrets.drivers.store.contract import LIST, STORE_SPEC_VERSION
from launchwright.secrets.services.dotenv import parse_dotenv
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

_Path = Annotated[str, StringConstraints(min_length=1)]


class FileConfig(BaseModel):
    """One dotenv file, or several. A later file wins for a key."""

    model_config = ConfigDict(extra="forbid")

    path: _Path | Annotated[list[_Path], Field(min_length=1)]


class FileSecretsDriver(BaseDriver):
    """Reads secrets from dotenv files. It supports ``list``. It reads the files on each call,
    so an edit takes effect without a restart. A missing file fails at construction."""

    def __init__(self, cfg: dict[str, Any]) -> None:
        super().__init__("file", STORE_SPEC_VERSION, [LIST])
        path = FileConfig.model_validate(cfg).path
        self.paths = [Path(p) for p in ([path] if isinstance(path, str) else path)]
        for p in self.paths:
            if not p.exists():
                raise LaunchwrightError(
                    "secrets.file.missing",
                    f"secrets file {p} does not exist",
                    context={"key": "path", "path": str(p)},
                )

    async def get(self, key: str) -> str | None:
        return self._load().get(key)

    async def list(self, prefix: str) -> list[str]:
        return sorted(k for k in self._load() if k.startswith(prefix))

    async def close(self) -> None:
        return None

    def _load(self) -> dict[str, str]:
        merged: dict[str, str] = {}
        for p in self.paths:
            try:
                text = p.read_text(encoding="utf-8")
            except (OSError, UnicodeDecodeError) as error:
                raise LaunchwrightError(
                    "secrets.file.read", f"cannot read secrets file {p}", context={"path": str(p)}
                ) from error
            merged.update(parse_dotenv(text, str(p)))
        return merged
