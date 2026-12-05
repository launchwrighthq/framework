"""``weights.lock``: the weight sets of a project, with the size and sha256 of every file.

The lock is TOML::

    version = 1

    [[set]]
    name = "whisper"
    source = "hf:Systran/faster-whisper-large-v3@edaa852ec7e145841d8ffdb056a99866b5f0a478"
    meta = { services = ["gpu.stt"], role = "transcribe" }
    files = [
      { path = "model.bin", size = 3087284237, sha256 = "<64 hex>" },
    ]

``source`` tells a person or a broker where the bytes come from. The cache does not read it.
``meta`` is optional project data: each value is a string, an integer, a boolean or an array of
those. The digest of a set is the sha256 of its name, source and files, so a changed file changes
that set only, and a ``meta`` edit changes no digest.
"""

from __future__ import annotations

import hashlib
import os
import re
import tomllib
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field, replace
from pathlib import Path, PurePosixPath
from typing import Any

from launchwright.kernel import LaunchwrightError
from launchwright.kernel import hash_file as kernel_hash_file

LOCK_VERSION = 1
CHUNK = 8 << 20

NAME_RE = re.compile(r"[a-z0-9][a-z0-9._-]*")
SHA256_RE = re.compile(r"[0-9a-f]{64}")
_SET_KEYS = frozenset({"name", "source", "meta", "files"})
_BARE_KEY = re.compile(r"[A-Za-z0-9_-]+")

MetaScalar = str | int | bool
#: One value of ``WeightSet.meta``. A TOML array reads as a tuple.
MetaValue = MetaScalar | tuple[MetaScalar, ...]
_FILE_KEYS = frozenset({"path", "size", "sha256"})


@dataclass(frozen=True, slots=True)
class LockedFile:
    """One file of a set. ``path`` is POSIX and relative to the folder of the set."""

    path: str
    size: int
    sha256: str


@dataclass(frozen=True, slots=True)
class WeightSet:
    """One weight set: a name, the source pin, the files sorted by path, and project ``meta``."""

    name: str
    source: str
    files: tuple[LockedFile, ...]
    meta: Mapping[str, MetaValue] = field(default_factory=dict, hash=False)

    @property
    def digest(self) -> str:
        """The sha256 of the canonical text of the set."""
        return set_digest(self)

    @property
    def size(self) -> int:
        return sum(file.size for file in self.files)


@dataclass(frozen=True, slots=True)
class WeightsLock:
    """Every set of one lock file, by name."""

    sets: Mapping[str, WeightSet]

    def get(self, name: str) -> WeightSet:
        """The set ``name``. Raise ``weights.set.unknown``."""
        found = self.sets.get(name)
        if found is None:
            raise LaunchwrightError(
                "weights.set.unknown",
                f"weights.lock has no set '{name}'",
                context={"set": name, "known": sorted(self.sets)},
            )
        return found

    def select(self, names: Iterable[str] | None = None) -> list[WeightSet]:
        """The named sets, or every set, smallest first."""
        chosen = list(self.sets.values()) if names is None else [self.get(n) for n in names]
        return sorted(chosen, key=lambda s: (s.size, s.name))

    def with_set(self, weight_set: WeightSet) -> WeightsLock:
        """A copy of the lock where ``weight_set`` adds or replaces the set of its name."""
        return WeightsLock({**self.sets, weight_set.name: weight_set})


def strip_meta(lock: WeightsLock) -> WeightsLock:
    """The lock with an empty ``meta`` on each set. Every digest stays."""
    return WeightsLock({name: replace(found, meta={}) for name, found in lock.sets.items()})


def with_meta(lock: WeightsLock, source: WeightsLock) -> WeightsLock:
    """``lock`` where each set takes the ``meta`` of the set of the same name in ``source``.

    A set that ``source`` lacks keeps its own ``meta``. Raise ``weights.lock.meta_mismatch`` when
    ``source`` holds a set that ``lock`` lacks, or a set with another digest.
    """
    unknown = sorted(set(source.sets) - set(lock.sets))
    changed = sorted(
        name
        for name, found in source.sets.items()
        if name in lock.sets and found.digest != lock.sets[name].digest
    )
    if unknown or changed:
        problems = [f"set {name} is not in the lock" for name in unknown]
        problems += [f"set {name} has another digest" for name in changed]
        raise LaunchwrightError(
            "weights.lock.meta_mismatch",
            f"the meta source does not fit the lock: {'; '.join(problems)}",
            context={"unknown": unknown, "changed": changed},
        )
    sets = {
        name: replace(found, meta=dict(source.sets[name].meta)) if name in source.sets else found
        for name, found in lock.sets.items()
    }
    return WeightsLock(sets)


def set_digest(weight_set: WeightSet) -> str:
    """The sha256 of ``name``, ``source`` and one ``<size> <sha256> <path>`` line per file."""
    lines = [weight_set.name, weight_set.source]
    lines += [f"{f.size} {f.sha256} {f.path}" for f in sorted(weight_set.files, key=_by_path)]
    return hashlib.sha256(("\n".join(lines) + "\n").encode()).hexdigest()


def path_problem(path: object) -> str | None:
    """Why ``path`` is not a plain relative POSIX path inside the set folder, or None."""
    if not isinstance(path, str) or path == "":
        return "path must be a non-empty string"
    if "\\" in path or "\0" in path or PurePosixPath(path).is_absolute():
        return f"path {path!r} must be a relative POSIX path"
    if any(part in {"", ".", ".."} for part in path.split("/")):
        return f"path {path!r} has an empty, '.' or '..' segment"
    return None


def _file(where: str, item: Any, problems: list[str]) -> LockedFile | None:
    if not isinstance(item, dict):
        problems.append(f"{where}: a file must be a table")
        return None
    found = len(problems)
    problems += [f"{where}: unknown key {key!r}" for key in sorted(set(item) - _FILE_KEYS)]
    path_error = path_problem(item.get("path"))
    if path_error is not None:
        problems.append(f"{where}: {path_error}")
    size = item.get("size")
    if not isinstance(size, int) or isinstance(size, bool) or size < 0:
        problems.append(f"{where}: size must be an integer of 0 or more")
    sha256 = item.get("sha256")
    if not isinstance(sha256, str) or not SHA256_RE.fullmatch(sha256):
        problems.append(f"{where}: sha256 must be 64 lowercase hex digits")
    if len(problems) > found:
        return None
    return LockedFile(str(item["path"]), int(item["size"]), str(item["sha256"]))


def _is_scalar(value: object) -> bool:
    return isinstance(value, str | int | bool)


def _meta(where: str, raw: object, problems: list[str]) -> dict[str, MetaValue]:
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        problems.append(f"{where}: meta must be a table")
        return {}
    meta: dict[str, MetaValue] = {}
    for key, value in raw.items():
        if _is_scalar(value):
            meta[key] = value
        elif isinstance(value, list) and all(_is_scalar(v) for v in value):
            meta[key] = tuple(value)
        else:
            problems.append(
                f"{where}: meta key {key!r} must be a string, an integer, a boolean "
                "or an array of those"
            )
    return meta


def _set(index: int, item: Any, problems: list[str]) -> WeightSet | None:
    where = f"set {index + 1}"
    if not isinstance(item, dict):
        problems.append(f"{where}: a set must be a table")
        return None
    name = item.get("name")
    if isinstance(name, str) and NAME_RE.fullmatch(name):
        where = f"set {name}"
    else:
        problems.append(f"{where}: name must be lowercase letters, digits, '.', '_' or '-'")
    found = len(problems)
    problems += [f"{where}: unknown key {key!r}" for key in sorted(set(item) - _SET_KEYS)]
    source = item.get("source")
    if not isinstance(source, str) or source.strip() == "":
        problems.append(f"{where}: source must be a non-empty string")
    raw_files = item.get("files")
    if not isinstance(raw_files, list) or not raw_files:
        problems.append(f"{where}: files must be a non-empty array")
        raw_files = []
    files = [_file(f"{where} file {n + 1}", f, problems) for n, f in enumerate(raw_files)]
    paths = [f.path for f in files if f is not None]
    problems += [f"{where}: path {p!r} appears twice" for p in sorted(_twice(paths))]
    meta = _meta(where, item.get("meta"), problems)
    if len(problems) > found or not isinstance(name, str) or not NAME_RE.fullmatch(name):
        return None
    kept = tuple(sorted((f for f in files if f is not None), key=_by_path))
    return WeightSet(name, str(source), kept, meta)


def lock_problems(data: Mapping[str, Any]) -> tuple[WeightsLock, list[str]]:
    """The sets of a parsed TOML document, and every problem. ``parse_lock`` raises on a problem."""
    problems = [f"lock: unknown key {key!r}" for key in sorted(set(data) - {"version", "set"})]
    version = data.get("version", LOCK_VERSION)
    if version != LOCK_VERSION or isinstance(version, bool):
        problems.append(f"lock: version must be {LOCK_VERSION}")
    raw_sets = data.get("set", [])
    if not isinstance(raw_sets, list):
        problems.append("lock: set must be an array of tables ([[set]])")
        raw_sets = []
    sets: dict[str, WeightSet] = {}
    for index, item in enumerate(raw_sets):
        parsed = _set(index, item, problems)
        if parsed is None:
            continue
        if parsed.name in sets:
            problems.append(f"set {parsed.name}: the name appears twice")
            continue
        sets[parsed.name] = parsed
    return WeightsLock(sets), problems


def parse_lock(text: str, *, origin: str = "weights.lock") -> WeightsLock:
    """Parse lock text. Raise ``weights.lock.invalid`` with every problem in the context."""
    try:
        data = tomllib.loads(text)
    except tomllib.TOMLDecodeError as error:
        raise LaunchwrightError(
            "weights.lock.invalid",
            f"{origin} is not valid TOML: {error}",
            context={"lock": origin, "problems": [str(error)]},
        ) from error
    lock, problems = lock_problems(data)
    if problems:
        raise LaunchwrightError(
            "weights.lock.invalid",
            f"{origin} has {len(problems)} problems: {'; '.join(problems[:5])}",
            context={"lock": origin, "problems": problems},
        )
    return lock


def load_lock(path: str | os.PathLike[str]) -> WeightsLock:
    """Read and parse a lock file. Raise ``weights.lock.missing`` when it does not exist."""
    target = Path(path)
    try:
        text = target.read_text(encoding="utf-8")
    except FileNotFoundError as error:
        raise LaunchwrightError(
            "weights.lock.missing", f"no lock file at {target}", context={"lock": str(target)}
        ) from error
    except OSError as error:
        raise LaunchwrightError(
            "weights.lock.unreadable", f"cannot read {target}", context={"lock": str(target)}
        ) from error
    return parse_lock(text, origin=str(target))


def _toml_string(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace('"', '\\"')
    escaped = "".join(c if c >= " " and c != "\x7f" else f"\\u{ord(c):04x}" for c in escaped)
    return f'"{escaped}"'


def _toml_scalar(value: MetaScalar) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value) if isinstance(value, int) else _toml_string(value)


def _toml_meta(meta: Mapping[str, MetaValue]) -> str:
    items = []
    for key in sorted(meta):
        value = meta[key]
        rendered = (
            f"[{', '.join(_toml_scalar(v) for v in value)}]"
            if isinstance(value, tuple | list)
            else _toml_scalar(value)
        )
        name = key if _BARE_KEY.fullmatch(key) else _toml_string(key)
        items.append(f"{name} = {rendered}")
    return f"meta = {{ {', '.join(items)} }}"


def dump_lock(lock: WeightsLock) -> str:
    """The canonical TOML text of a lock: sets by name, files by path. ``parse_lock`` reads it."""
    out = [
        "# Generated by `lw-weights lock`. Each file pins its size and sha256.",
        f"version = {LOCK_VERSION}",
    ]
    for name in sorted(lock.sets):
        weight_set = lock.sets[name]
        out += ["", "[[set]]", f"name = {_toml_string(name)}"]
        out.append(f"source = {_toml_string(weight_set.source)}")
        if weight_set.meta:
            out.append(_toml_meta(weight_set.meta))
        out.append("files = [")
        out += [
            f"  {{ path = {_toml_string(f.path)}, size = {f.size}, "
            f"sha256 = {_toml_string(f.sha256)} }},"
            for f in sorted(weight_set.files, key=_by_path)
        ]
        out.append("]")
    return "\n".join(out) + "\n"


def write_lock(path: str | os.PathLike[str], lock: WeightsLock) -> None:
    """Write the lock file atomically: a temporary file in the same folder, then a rename."""
    target = Path(path)
    tmp = target.with_name(f".{target.name}.{os.getpid()}.tmp")
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp.write_text(dump_lock(lock), encoding="utf-8")
        os.replace(tmp, target)
    except OSError as error:
        tmp.unlink(missing_ok=True)
        raise LaunchwrightError(
            "weights.lock.write", f"cannot write {target}", context={"lock": str(target)}
        ) from error


def hash_file(path: Path) -> str:
    """The sha256 of a file."""
    return kernel_hash_file(path)


def lock_folder(folder: str | os.PathLike[str], *, name: str, source: str) -> WeightSet:
    """Hash every file under ``folder`` into one set.

    A path with a segment that starts with ``.`` (``.git``, ``.cache``) is left out. A symlink to a
    file is read as the file it points to.
    """
    root = Path(folder)
    if not root.is_dir():
        raise LaunchwrightError(
            "weights.lock.folder", f"{root} is not a folder", context={"folder": str(root)}
        )
    files: list[LockedFile] = []
    for path in sorted(root.rglob("*")):
        relative = path.relative_to(root).as_posix()
        if any(part.startswith(".") for part in relative.split("/")) or not path.is_file():
            continue
        try:
            files.append(LockedFile(relative, path.stat().st_size, hash_file(path)))
        except OSError as error:
            raise LaunchwrightError(
                "weights.lock.folder", f"cannot read {path}", context={"file": str(path)}
            ) from error
    weight_set = {"name": name, "source": source, "files": [_as_table(f) for f in files]}
    problems: list[str] = []
    parsed = _set(0, weight_set, problems)
    if parsed is None:
        raise LaunchwrightError(
            "weights.lock.invalid",
            f"cannot lock {root}: {'; '.join(problems[:5])}",
            context={"folder": str(root), "problems": problems},
        )
    return parsed


def _as_table(file: LockedFile) -> dict[str, Any]:
    return {"path": file.path, "size": file.size, "sha256": file.sha256}


def _by_path(file: LockedFile) -> str:
    return file.path


def _twice(items: Iterable[str]) -> set[str]:
    seen: set[str] = set()
    twice: set[str] = set()
    for item in items:
        (twice if item in seen else seen).add(item)
    return twice
