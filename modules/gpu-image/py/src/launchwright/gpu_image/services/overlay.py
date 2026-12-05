"""Quick update by code overlay.

Publish side: ``pack_overlay`` makes a gzipped tar of the code tree and ``lw-overlay.json``.
``publish_overlay`` puts it into storage at ``<prefix>/<target>/<B>/<C>.tar.gz`` and then the
pointer ``<prefix>/<target>/<B>/target.json``. The pointer goes last, so a host never reads a
pointer to a missing tarball.

Host side: ``ReleaseHost`` keeps the releases of one image.

    <root>/releases/<C>/     one release: the code tree and lw-overlay.json
    <root>/current           symlink to releases/<C>: the code the process runs
    <root>/previous          symlink to the release before current
    <root>/state.json        the pending health check and the failure count per code
    <root>/update.lock       the flock of one update

``update`` downloads the tarball, checks its size and sha256, extracts it into a new release
folder, swaps ``current`` atomically (a new symlink renamed over the old one), calls the restart
hook, and runs the health check. A failed or late health check points ``current`` back to the
previous release and restarts again. No URL goes to a log line or an error.
"""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import logging
import os
import py_compile
import shutil
import sys
import tarfile
import tempfile
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import asdict, dataclass, field
from enum import StrEnum
from pathlib import Path
from typing import Any

from launchwright.kernel import DEV_RELEASE, LaunchwrightError
from launchwright.storage import StorageDriver, assert_key

from .pull import file_lock
from .tags import HASH
from .tree import TreeEntry

log = logging.getLogger("launchwright.gpu_image")

OVERLAY_VERSION = 1
MANIFEST = "lw-overlay.json"
#: A code that failed this many health checks on one host is refused there.
MAX_FAILURES = 2
DEFAULT_HEALTH_SECONDS = 180.0


@dataclass(frozen=True)
class Overlay:
    """A packed overlay: the tarball and what it holds."""

    data: bytes
    target: str
    base: str
    code: str
    bytecode: bool
    cache_tag: str | None
    files: int

    @property
    def sha256(self) -> str:
        return hashlib.sha256(self.data).hexdigest()

    @property
    def size(self) -> int:
        return len(self.data)


@dataclass(frozen=True)
class OverlayRef:
    """Where an overlay is and what its bytes must be. The ``target.json`` pointer holds it."""

    target: str
    base: str
    code: str
    key: str
    sha256: str
    size: int
    bytecode: bool = False
    cache_tag: str | None = None

    def to_json(self) -> bytes:
        return json.dumps({"version": OVERLAY_VERSION, **asdict(self)}, sort_keys=True).encode()

    @classmethod
    def from_json(cls, data: bytes) -> OverlayRef:
        try:
            raw = json.loads(data.decode("utf-8"))
        except (UnicodeDecodeError, ValueError) as error:
            raise pointer_invalid() from error
        if not isinstance(raw, dict) or raw.get("version") != OVERLAY_VERSION:
            raise pointer_invalid()
        return cls.from_fields(raw)

    @classmethod
    def from_fields(cls, raw: Mapping[str, Any]) -> OverlayRef:
        """The ref of the pointer fields. The broker overlay reply carries the same fields."""
        try:
            ref = cls(
                target=str(raw["target"]),
                base=str(raw["base"]),
                code=str(raw["code"]),
                key=assert_key(str(raw["key"])),
                sha256=str(raw["sha256"]),
                size=int(raw["size"]),
                bytecode=bool(raw.get("bytecode", False)),
                cache_tag=raw.get("cache_tag"),
            )
        except (ValueError, KeyError, TypeError, LaunchwrightError) as error:
            raise pointer_invalid() from error
        if not (HASH.match(ref.base) and HASH.match(ref.code)) or len(ref.sha256) != 64:
            raise pointer_invalid()
        return ref


def pointer_invalid() -> LaunchwrightError:
    return LaunchwrightError("gpu-image.overlay.pointer", "the overlay pointer is not valid")


def _info(name: str, *, size: int = 0, mode: int = 0o644) -> tarfile.TarInfo:
    info = tarfile.TarInfo(name)
    info.size = size
    info.mode = mode
    info.mtime = 0
    info.uid = info.gid = 0
    info.uname = info.gname = ""
    return info


def _bytecode(path: Path, rel: str) -> bytes:
    """The legacy ``.pyc`` of one source, with an unchecked hash so no source is needed."""
    with tempfile.TemporaryDirectory() as folder:
        out = Path(folder) / "out.pyc"
        try:
            py_compile.compile(
                str(path),
                cfile=str(out),
                dfile=rel,
                doraise=True,
                invalidation_mode=py_compile.PycInvalidationMode.UNCHECKED_HASH,
            )
        except py_compile.PyCompileError as error:
            raise LaunchwrightError(
                "gpu-image.overlay.compile", f"cannot compile {rel}", context={"path": rel}
            ) from error
        return out.read_bytes()


def pack_overlay(
    root: str | Path,
    entries: Sequence[TreeEntry],
    *,
    target: str,
    base: str,
    code: str,
    bytecode: bool = False,
    release: str = DEV_RELEASE,
) -> Overlay:
    """A deterministic tar.gz of the code tree: sorted members, time 0, owner 0.

    With ``bytecode`` each ``.py`` file goes in as a legacy ``.pyc`` of this interpreter, and
    the manifest names the interpreter, so a host with another Python refuses it. ``release``
    is the release id of the build that packs it. ``running_code`` reads it on the host.
    """
    project = Path(root).resolve()
    cache_tag = sys.implementation.cache_tag if bytecode else None
    manifest = {
        "version": OVERLAY_VERSION,
        "target": target,
        "base": base,
        "code": code,
        "release": release,
        "bytecode": bytecode,
        "cache_tag": cache_tag,
        "files": len(entries),
    }
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w", format=tarfile.PAX_FORMAT) as archive:
        body = json.dumps(manifest, sort_keys=True).encode()
        archive.addfile(_info(MANIFEST, size=len(body)), io.BytesIO(body))
        for entry in entries:
            if entry.kind == "link":
                info = _info(entry.path, mode=0o777)
                info.type = tarfile.SYMTYPE
                info.linkname = entry.target
                archive.addfile(info)
                continue
            source = project / entry.path
            mode = 0o755 if entry.executable else 0o644
            if bytecode and entry.path.endswith(".py"):
                data = _bytecode(source, entry.path)
                name = entry.path[:-3] + ".pyc"
            else:
                data = source.read_bytes()
                name = entry.path
                if hashlib.sha256(data).hexdigest() != entry.sha256:
                    raise LaunchwrightError(
                        "gpu-image.overlay.changed",
                        f"{entry.path} changed while the overlay was packed",
                        context={"path": entry.path},
                    )
            archive.addfile(_info(name, size=len(data), mode=mode), io.BytesIO(data))
    packed = io.BytesIO()
    with gzip.GzipFile(filename="", mode="wb", fileobj=packed, mtime=0) as zipped:
        zipped.write(raw.getvalue())
    return Overlay(packed.getvalue(), target, base, code, bytecode, cache_tag, len(entries))


def overlay_key(prefix: str, target: str, base: str, code: str) -> str:
    return assert_key(f"{prefix}/{target}/{base}/{code}.tar.gz")


def pointer_key(prefix: str, target: str, base: str) -> str:
    return assert_key(f"{prefix}/{target}/{base}/target.json")


def publish_overlay(driver: StorageDriver, prefix: str, overlay: Overlay) -> OverlayRef:
    """Put the tarball, then the pointer of its target and base."""
    key = overlay_key(prefix, overlay.target, overlay.base, overlay.code)
    driver.put(key, overlay.data, content_type="application/gzip")
    ref = OverlayRef(
        overlay.target,
        overlay.base,
        overlay.code,
        key,
        overlay.sha256,
        overlay.size,
        overlay.bytecode,
        overlay.cache_tag,
    )
    driver.put(
        pointer_key(prefix, overlay.target, overlay.base),
        ref.to_json(),
        content_type="application/json",
        cache_control="no-cache",
    )
    log.info("overlay %s/%s/%s published (%d bytes)", ref.target, ref.base, ref.code, ref.size)
    return ref


def read_pointer(driver: StorageDriver, prefix: str, target: str, base: str) -> OverlayRef | None:
    """The published overlay of a target and base, or None."""
    data = driver.get(pointer_key(prefix, target, base))
    return None if data is None else OverlayRef.from_json(data)


def storage_fetch(driver: StorageDriver) -> Callable[[OverlayRef], bytes]:
    """A fetch that reads the tarball from a storage driver."""

    def fetch(ref: OverlayRef) -> bytes:
        data = driver.get(ref.key)
        if data is None:
            raise LaunchwrightError(
                "gpu-image.overlay.missing",
                f"storage holds no overlay {ref.code} of {ref.target}/{ref.base}",
                context={"key": ref.key},
            )
        return data

    return fetch


def reexec() -> None:
    """The default restart hook: replace this process with a new run of the same argv."""
    sys.stdout.flush()
    sys.stderr.flush()
    os.execv(sys.executable, [sys.executable, *sys.argv])


class UpdateStatus(StrEnum):
    #: ``current`` already was the code of the overlay.
    UNCHANGED = "unchanged"
    #: No health check was pending.
    STEADY = "steady"
    CONFIRMED = "confirmed"
    ROLLED_BACK = "rolled_back"


@dataclass(frozen=True)
class UpdateResult:
    status: UpdateStatus
    code: str | None
    previous: str | None = None
    reason: str | None = None


@dataclass
class HostState:
    pending: dict[str, Any] | None = None
    failures: dict[str, int] = field(default_factory=dict)
    failed: str | None = None


def linked_code(root: Path, link: Path) -> str | None:
    """The code that ``link`` points at, when ``<root>/releases/<code>`` is a folder, else None."""
    try:
        target = os.readlink(link)
    except FileNotFoundError:
        return None
    except OSError as error:
        raise LaunchwrightError(
            "gpu-image.release.link", f"cannot read {link}", context={"link": str(link)}
        ) from error
    name = Path(target).name
    return name if HASH.match(name) and (root / "releases" / name).is_dir() else None


class ReleaseHost:
    """The releases of one image on one host. ``base`` and ``target`` come from the image."""

    def __init__(
        self,
        root: str | Path,
        *,
        target: str,
        base: str,
        health_seconds: float = DEFAULT_HEALTH_SECONDS,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self.root = Path(root)
        self.target = target
        self.base = base
        self.health_seconds = health_seconds
        self.clock = clock

    @property
    def releases(self) -> Path:
        return self.root / "releases"

    @property
    def current_link(self) -> Path:
        return self.root / "current"

    @property
    def previous_link(self) -> Path:
        return self.root / "previous"

    @property
    def state_path(self) -> Path:
        return self.root / "state.json"

    def release(self, code: str) -> Path:
        return self.releases / code

    def current(self) -> str | None:
        return linked_code(self.root, self.current_link)

    def previous(self) -> str | None:
        return linked_code(self.root, self.previous_link)

    def read_state(self) -> HostState:
        try:
            raw = json.loads(self.state_path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return HostState()
        except (OSError, ValueError) as error:
            raise LaunchwrightError(
                "gpu-image.release.state",
                f"cannot read {self.state_path}",
                context={"path": str(self.state_path)},
            ) from error
        pending = raw.get("pending")
        failures = raw.get("failures") or {}
        failed = raw.get("failed")
        return HostState(
            pending if isinstance(pending, dict) else None,
            {str(k): int(v) for k, v in failures.items()},
            failed if isinstance(failed, str) else None,
        )

    def write_state(self, state: HostState) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        body = {"pending": state.pending, "failures": state.failures, "failed": state.failed}
        temporary = self.state_path.with_name(f".{self.state_path.name}.new")
        temporary.write_text(json.dumps(body, sort_keys=True), encoding="utf-8")
        os.replace(temporary, self.state_path)

    def point(self, link: Path, code: str | None) -> None:
        """Point a link at ``releases/<code>`` atomically, or remove it for None."""
        if code is None:
            link.unlink(missing_ok=True)
            return
        fresh = link.with_name(f".{link.name}.new")
        fresh.unlink(missing_ok=True)
        os.symlink(f"releases/{code}", fresh)
        os.replace(fresh, link)

    def install(self, ref: OverlayRef, data: bytes) -> Path:
        """Check the bytes and the manifest, then extract into ``releases/<C>``.

        Nothing switches.
        """
        if ref.target != self.target or ref.base != self.base:
            raise LaunchwrightError(
                "gpu-image.overlay.base",
                f"overlay {ref.target}/{ref.base} does not fit image {self.target}/{self.base}",
                context={
                    "overlay": f"{ref.target}/{ref.base}",
                    "image": f"{self.target}/{self.base}",
                },
            )
        if len(data) != ref.size or hashlib.sha256(data).hexdigest() != ref.sha256:
            raise LaunchwrightError(
                "gpu-image.overlay.digest",
                f"overlay {ref.code} differs from its pointer; nothing is installed",
                context={"code": ref.code, "expected_size": ref.size, "actual_size": len(data)},
            )
        if ref.bytecode and ref.cache_tag != sys.implementation.cache_tag:
            raise LaunchwrightError(
                "gpu-image.overlay.python",
                f"overlay {ref.code} holds bytecode of {ref.cache_tag}, this host runs "
                f"{sys.implementation.cache_tag}",
                context={"code": ref.code, "cache_tag": ref.cache_tag},
            )
        final = self.release(ref.code)
        if final.is_dir():
            self._check_manifest(final, ref)
            return final
        self.releases.mkdir(parents=True, exist_ok=True)
        staging = self.releases / f".{ref.code}.partial"
        shutil.rmtree(staging, ignore_errors=True)
        staging.mkdir()
        try:
            with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
                archive.extractall(staging, filter="data")
            self._check_manifest(staging, ref)
        except (tarfile.TarError, OSError, EOFError) as error:
            shutil.rmtree(staging, ignore_errors=True)
            raise LaunchwrightError(
                "gpu-image.overlay.archive",
                f"overlay {ref.code} does not extract",
                context={"code": ref.code},
            ) from error
        except LaunchwrightError:
            shutil.rmtree(staging, ignore_errors=True)
            raise
        os.replace(staging, final)
        return final

    def _check_manifest(self, folder: Path, ref: OverlayRef) -> None:
        try:
            manifest = json.loads((folder / MANIFEST).read_text(encoding="utf-8"))
        except (OSError, ValueError) as error:
            raise LaunchwrightError(
                "gpu-image.overlay.archive",
                f"overlay {ref.code} has no readable {MANIFEST}",
                context={"code": ref.code},
            ) from error
        found = (manifest.get("target"), manifest.get("base"), manifest.get("code"))
        if found != (ref.target, ref.base, ref.code):
            raise LaunchwrightError(
                "gpu-image.overlay.archive",
                f"the manifest of overlay {ref.code} names {'/'.join(map(str, found))}",
                context={"code": ref.code},
            )

    def switch(self, code: str) -> None:
        """Make ``code`` current, keep the one before as ``previous``, start the health clock."""
        before = self.current()
        self.point(self.previous_link, before)
        self.point(self.current_link, code)
        state = self.read_state()
        state.pending = {
            "code": code,
            "previous": before,
            "deadline": self.clock() + self.health_seconds,
        }
        self.write_state(state)
        log.info("release %s is current (was %s)", code, before or "none")

    def update(
        self,
        ref: OverlayRef,
        fetch: Callable[[OverlayRef], bytes],
        *,
        restart: Callable[[], None],
        health: Callable[[Path], bool],
    ) -> UpdateResult:
        """Install and switch to ``ref``, restart, then settle the health check.

        ``restart`` is the re-exec hook. ``reexec`` never returns: the new process calls
        ``settle`` at its start. A hook that returns (it restarts a child process) lets this
        call settle at once.
        """
        with file_lock(self.root / "update.lock", busy="gpu-image.update.busy"):
            if self.current() == ref.code:
                return UpdateResult(UpdateStatus.UNCHANGED, ref.code, self.previous())
            state = self.read_state()
            if state.failures.get(ref.code, 0) >= MAX_FAILURES:
                raise LaunchwrightError(
                    "gpu-image.overlay.refused",
                    f"code {ref.code} failed its health check {MAX_FAILURES} times on this host",
                    context={"code": ref.code},
                )
            self.install(ref, fetch(ref))
            self.switch(ref.code)
        restart()
        return self.settle(health, restart=restart)

    def settle(
        self, health: Callable[[Path], bool], *, restart: Callable[[], None]
    ) -> UpdateResult:
        """Run the pending health check. Pass: keep the release and prune old ones. Fail: roll
        back and restart.

        A check that starts after the deadline is late and fails without a probe: the process
        that switched died before it settled. ``health`` bounds its own time.
        """
        state = self.read_state()
        pending = state.pending
        if pending is None:
            return UpdateResult(UpdateStatus.STEADY, self.current(), self.previous())
        code = str(pending["code"])
        late = self.clock() > float(pending.get("deadline", 0))
        if not late and health(self.release(code)):
            state.pending = None
            state.failures.pop(code, None)
            state.failed = None
            self.write_state(state)
            self.prune()
            log.info("release %s is healthy", code)
            return UpdateResult(UpdateStatus.CONFIRMED, code, self.previous())
        reason = "late" if late else "unhealthy"
        restored = self.rollback(reason)
        restart()
        return UpdateResult(UpdateStatus.ROLLED_BACK, restored, code, reason)

    def rollback(self, reason: str) -> str | None:
        """Point ``current`` back at the release before the pending one. Count the failure."""
        state = self.read_state()
        pending = state.pending or {}
        failed = str(pending.get("code", ""))
        previous = pending.get("previous")
        self.point(self.current_link, previous if isinstance(previous, str) else None)
        self.point(self.previous_link, None)
        if failed:
            state.failures[failed] = state.failures.get(failed, 0) + 1
            state.failed = failed
        state.pending = None
        self.write_state(state)
        log.error("release %s rolled back: %s", failed or "none", reason)
        return previous if isinstance(previous, str) else None

    def prune(self) -> list[str]:
        """Delete releases other than ``current`` and ``previous``. Return their codes."""
        keep = {self.current(), self.previous()}
        removed: list[str] = []
        if not self.releases.is_dir():
            return removed
        for child in sorted(self.releases.iterdir()):
            mine = child.is_dir() and not child.is_symlink() and HASH.match(child.name)
            if mine and child.name not in keep:
                shutil.rmtree(child)
                removed.append(child.name)
        return removed
