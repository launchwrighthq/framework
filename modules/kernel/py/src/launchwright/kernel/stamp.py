"""The stamp of a build: config section ``stamp``, as in the TS kernel."""

from __future__ import annotations

import re
from collections.abc import Mapping
from datetime import datetime
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from .clock import SystemClock
from .errors import LaunchwrightError

DEV_RELEASE = "dev"
RELEASE_ID = re.compile(r"^[1-9][0-9]{0,8}-[0-9a-f]{7}$")
SEMVER = re.compile(
    r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)"
    r"(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?$"
)
NO_VERSION = "0.0.0"
VERSION_FILE = "VERSION"
STAMP_VARS = {
    "version": "LW_VERSION",
    "release": "LW_RELEASE",
    "commit": "LW_COMMIT",
    "built_at": "LW_BUILT_AT",
}
SHA = re.compile(r"^[0-9a-f]{40}$")


class Stamp(BaseModel):
    """Version, release id, commit and build time of the running code. ``builtAt`` is the key."""

    model_config = ConfigDict(frozen=True, extra="forbid", populate_by_name=True)

    version: str
    release: str
    commit: str | None = None
    built_at: str = Field(alias="builtAt")

    @field_validator("version")
    @classmethod
    def _version(cls, value: str) -> str:
        if not SEMVER.match(value):
            raise ValueError("must be semver MAJOR.MINOR.PATCH[-pre] with no build metadata")
        return value

    @field_validator("release")
    @classmethod
    def _release(cls, value: str) -> str:
        if value != DEV_RELEASE and not RELEASE_ID.match(value):
            raise ValueError(f"must be {DEV_RELEASE} or <build>-<sha7>")
        return value

    @field_validator("commit")
    @classmethod
    def _commit(cls, value: str | None) -> str | None:
        if value is not None and not SHA.match(value):
            raise ValueError("must be 40 lower-case hex digits")
        return value

    @field_validator("built_at")
    @classmethod
    def _built_at(cls, value: str) -> str:
        try:
            datetime.fromisoformat(value)
        except ValueError as e:
            raise ValueError("must be an ISO date and time") from e
        return value

    def section(self) -> dict[str, str | None]:
        """The section as the TS kernel holds it: ``builtAt`` in camel case."""
        return self.model_dump(by_alias=True)


def dev_stamp(now: datetime | None = None) -> Stamp:
    """The stamp of a run with no build variables and no checkout facts."""
    at = (now or SystemClock().now()).isoformat()
    return Stamp.model_validate(
        {"version": NO_VERSION, "release": DEV_RELEASE, "commit": None, "built_at": at}
    )


def parse_version(text: str, file: str = VERSION_FILE) -> str:
    """The version in the text of a ``VERSION`` file. Raises ``release.version.file``."""
    body = text.removesuffix("\n").removesuffix("\r") if text.endswith("\n") else text
    if "\n" in body or "\r" in body:
        raise LaunchwrightError(
            "release.version.file",
            f"{file} must hold one line, the version",
            context={"file": file, "problem": "lines"},
        )
    if not SEMVER.match(body):
        raise LaunchwrightError(
            "release.version.file",
            f"{file} must hold a semver MAJOR.MINOR.PATCH[-pre] with no build metadata,"
            f' not "{body}"',
            context={"file": file, "problem": "semver"},
        )
    return body


def read_version_file(root: Path) -> str:
    """The version in ``<root>/VERSION``.

    Raises ``release.version.file`` whose ``context['problem']`` is ``missing``, ``lines`` or
    ``semver``.
    """
    file = root / VERSION_FILE
    try:
        text = file.read_text(encoding="utf-8")
    except FileNotFoundError as e:
        raise LaunchwrightError(
            "release.version.file",
            f"{file} is missing",
            context={"file": str(file), "problem": "missing"},
        ) from e
    return parse_version(text, str(file))


def _git_dir(start: Path) -> Path | None:
    for folder in [start, *start.parents]:
        dot_git = folder / ".git"
        if dot_git.is_dir():
            return dot_git
        if dot_git.is_file():
            match = re.search(r"^gitdir: (.+)$", dot_git.read_text(encoding="utf-8"), re.MULTILINE)
            if match is None:
                raise LaunchwrightError(
                    "kernel.stamp.commit",
                    f"{dot_git} names no gitdir",
                    context={"file": str(dot_git)},
                )
            return (folder / match.group(1).strip()).resolve()
    return None


def checkout_commit(root: Path) -> str | None:
    """The HEAD commit of the checkout that holds ``root``, read from ``.git`` with no git process.

    None when no ``.git`` is found or HEAD names no loose or packed ref.
    """
    git_dir = _git_dir(root.resolve())
    if git_dir is None:
        return None
    common_file = git_dir / "commondir"
    common = (
        (git_dir / common_file.read_text(encoding="utf-8").strip()).resolve()
        if common_file.is_file()
        else git_dir
    )
    head = (git_dir / "HEAD").read_text(encoding="utf-8").strip()
    if not head.startswith("ref: "):
        return head if SHA.match(head) else None
    ref = head.removeprefix("ref: ")
    for folder in (git_dir, common):
        if (folder / ref).is_file():
            return (folder / ref).read_text(encoding="utf-8").strip()
    packed = common / "packed-refs"
    if not packed.is_file():
        return None
    for line in packed.read_text(encoding="utf-8").splitlines():
        if line.endswith(f" {ref}"):
            return line.split(" ", 1)[0]
    return None


def project_root(start: Path) -> Path:
    """The nearest folder from ``start`` upward with ``launchwright.config.ts``, else ``start``."""
    for folder in [start, *start.parents]:
        if (folder / "launchwright.config.ts").is_file():
            return folder
    return start


def project_stamp(root: Path, env: Mapping[str, str], now: datetime | None = None) -> Stamp:
    """The stamp from the four ``LW_*`` build variables, each field with its own fallback.

    The fallback is ``VERSION`` at ``root`` (``0.0.0`` when missing), release ``dev``, the
    checkout commit and the load time. Raises ``kernel.stamp.invalid`` that names the variable.
    """
    given = {field: env.get(name) or None for field, name in STAMP_VARS.items()}
    raw = {
        "version": given["version"] or _fallback_version(root),
        "release": given["release"] or DEV_RELEASE,
        "commit": given["commit"] or checkout_commit(root),
        "built_at": given["built_at"] or (now or SystemClock().now()).isoformat(),
    }
    try:
        return Stamp.model_validate(raw)
    except ValidationError as e:
        first = e.errors(include_input=False, include_url=False)[0]
        field = str(first["loc"][0])
        where = STAMP_VARS[field] if given.get(field) else f"stamp.{field}"
        raise LaunchwrightError(
            "kernel.stamp.invalid",
            f"{where} {str(first['msg']).removeprefix('Value error, ')}",
            context={"field": field, "variable": STAMP_VARS[field]},
        ) from e


def _fallback_version(root: Path) -> str:
    try:
        return read_version_file(root)
    except LaunchwrightError as e:
        if e.context.get("problem") == "missing":
            return NO_VERSION
        raise
