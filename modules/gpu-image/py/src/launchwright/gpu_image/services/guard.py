"""The image guard: refuse an image that holds weights, an environment file or, when the image
is untrusted, the Python sources of the project.

The guard reads the file listing of every layer through ``DockerClient.files``. A file that a
later layer deletes still ships in the bytes of its own layer, so a whiteout does not cancel a
finding. Third-party sources stay allowed: the family venvs and the base Python hold them, and
triton compiles kernels from Python source.
"""

from __future__ import annotations

import fnmatch
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from enum import StrEnum
from pathlib import PurePosixPath

from launchwright.gpu_image.drivers.docker.contract import DockerClient, ImageFile
from launchwright.kernel import LaunchwrightError

#: Weight formats, refused at any size except as a small data file of an installed package.
WEIGHT_SUFFIXES = (".safetensors", ".gguf", ".ggml", ".ckpt", ".pt")
#: Formats that small package files also use, refused above the threshold.
LARGE_SUFFIXES = (".bin", ".pth", ".onnx", ".h5", ".msgpack", ".npz")
#: Folders that hold weights. An ``.onnx`` file under one is a weight at any size.
WEIGHT_DIRS = frozenset({"weights", "models", "checkpoints", "huggingface"})
INSTALL_DIRS = frozenset({"site-packages", "dist-packages"})
DEFAULT_THRESHOLD = 10 * 1024 * 1024
#: The roots that hold only project code: the release folders of the image.
DEFAULT_SOURCE_ROOTS = ("opt/lw/",)


class Reason(StrEnum):
    ENV_FILE = "env_file"
    WEIGHTS_DIR = "weights_dir"
    WEIGHTS_FILE = "weights_file"
    PYTHON_SOURCE = "python_source"


@dataclass(frozen=True)
class GuardPolicy:
    """What the guard refuses. ``trusted`` false also refuses the Python sources of the project."""

    trusted: bool = False
    threshold: int = DEFAULT_THRESHOLD
    #: Path prefixes (no leading ``/``) that hold only project code.
    source_roots: tuple[str, ...] = DEFAULT_SOURCE_ROOTS
    #: Project packages, refused as ``.py`` in any ``site-packages`` of an untrusted image.
    app_packages: tuple[str, ...] = ()
    #: Absolute path globs that the guard accepts, for example ``/usr/share/x/*.bin``.
    allow: tuple[str, ...] = ()


@dataclass(frozen=True)
class Finding:
    layer: str
    path: str
    size: int
    reason: Reason

    def __str__(self) -> str:
        return f"{self.reason}: /{self.path} ({self.size} bytes, layer {self.layer})"


@dataclass(frozen=True)
class GuardReport:
    """The result of one guard run."""

    ref: str
    trusted: bool
    files: int
    findings: list[Finding] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.findings

    def lines(self) -> list[str]:
        """The report as text: one line per finding, then a summary line."""
        trust = "trusted" if self.trusted else "untrusted"
        rows = [f"refused {finding}" for finding in self.findings]
        if self.ok:
            rows.append(f"guard {self.ref} ({trust}): clean, {self.files} files read")
        else:
            counts: dict[str, int] = {}
            for finding in self.findings:
                counts[finding.reason] = counts.get(finding.reason, 0) + 1
            summary = ", ".join(f"{count} {reason}" for reason, count in sorted(counts.items()))
            rows.append(
                f"guard {self.ref} ({trust}): {len(self.findings)} forbidden files of "
                f"{self.files} read: {summary}"
            )
        return rows


def clean_path(path: str) -> str:
    """A layer path without a leading ``./`` or ``/``."""
    while path.startswith(("./", "/")):
        path = path[1:] if path.startswith("/") else path[2:]
    return path


def _is_source(path: str, parts: Sequence[str], policy: GuardPolicy) -> bool:
    if path.startswith(policy.source_roots):
        return True
    for index, part in enumerate(parts[:-1]):
        if part in INSTALL_DIRS and parts[index + 1] in policy.app_packages:
            return True
    return False


def classify(path: str, size: int, policy: GuardPolicy) -> Reason | None:
    """The reason the guard refuses ``path``, or None."""
    clean = clean_path(path)
    posix = PurePosixPath(clean)
    name = posix.name
    if not name or name.startswith(".wh."):
        return None
    if name.startswith(".env"):
        return Reason.ENV_FILE
    if posix.parts[0] == "weights":
        return Reason.WEIGHTS_DIR
    lower = name.lower()
    folders = set(posix.parts[:-1])
    if lower.endswith(WEIGHT_SUFFIXES):
        if size <= policy.threshold and INSTALL_DIRS & folders:
            return None
        return Reason.WEIGHTS_FILE
    if lower.endswith(LARGE_SUFFIXES) and size > policy.threshold:
        return Reason.WEIGHTS_FILE
    if lower.endswith(".onnx") and WEIGHT_DIRS & folders:
        return Reason.WEIGHTS_FILE
    if not policy.trusted and lower.endswith(".py") and _is_source(clean, posix.parts, policy):
        return Reason.PYTHON_SOURCE
    return None


def scan(ref: str, files: Iterable[ImageFile], policy: GuardPolicy) -> GuardReport:
    """Classify each file of a listing."""
    findings: list[Finding] = []
    count = 0
    for file in files:
        count += 1
        reason = classify(file.path, file.size, policy)
        if reason is None:
            continue
        absolute = "/" + clean_path(file.path)
        if any(fnmatch.fnmatchcase(absolute, pattern) for pattern in policy.allow):
            continue
        findings.append(Finding(file.layer, clean_path(file.path), file.size, reason))
    return GuardReport(ref, policy.trusted, count, findings)


def guard_image(docker: DockerClient, ref: str, policy: GuardPolicy) -> GuardReport:
    """Read the files of a local image and classify each one."""
    return scan(ref, docker.files(ref), policy)


def refused(report: GuardReport) -> LaunchwrightError:
    """The error ``gpu-image.guard.refused``, with the report lines in its context."""
    return LaunchwrightError(
        "gpu-image.guard.refused",
        "\n".join(report.lines()),
        context={
            "ref": report.ref,
            "findings": [
                {"path": f"/{f.path}", "reason": str(f.reason), "size": f.size, "layer": f.layer}
                for f in report.findings
            ],
        },
    )
