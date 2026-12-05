"""The GPU image commands as functions, and the console script ``lw-gpu``.

    lw-gpu [--config lw.toml] [--root DIR] build [TARGET ...] [--variant trusted|untrusted]
           [--push] [--release ID] [--cache-from REF ...] [--cache-to REF ...]
    lw-gpu [--config lw.toml] [--root DIR] pull TARGET [--variant trusted|untrusted] [--wait]
    lw-gpu [--config lw.toml] [--root DIR] update TARGET
    lw-gpu [--config lw.toml] update --host [--host-root DIR] [--restart CMD] [--health CMD]
           [--code C]
    lw-gpu [--config lw.toml] [--root DIR] prune [TARGET ...]

``--config`` names a TOML file with a ``[gpu-image]`` table and, for overlays, a ``[storage]``
table. A host config with no ``[storage]`` table and a ``[gpu-image.broker]`` table (``url``,
``token``) takes the overlay ``--code`` through a broker-signed URL. With ``use = "always"`` in
that table, ``update --host`` takes the broker also when the file holds a ``[storage]`` table.
``url`` and ``token`` are the text, or ``{ env = "<KEY>" }`` for the env key that holds it.
``--code`` defaults to ``LW_TARGET_CODE``, which the host agent sets for its update command.
``build --release`` names the release id of ``image.json``. It defaults to ``LW_RELEASE``, then
``dev``. ``lw gpu`` of the ``lw`` CLI calls this script. Exit code 0 means done, 1 means refused
(guard, disk floor, missing image, rollback, a broker refusal), 2 means bad input.
"""

from __future__ import annotations

import argparse
import os
import shlex
import subprocess
import sys
import time
import tomllib
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path
from typing import Any, TextIO

import httpx
from launchwright.gpu_image.drivers.docker.contract import DockerClient
from launchwright.gpu_image.services.broker import BrokerOverlays
from launchwright.gpu_image.services.docker import DockerManager
from launchwright.gpu_image.services.images import BuildResult, GpuImages
from launchwright.gpu_image.services.overlay import OverlayRef, UpdateResult, UpdateStatus
from launchwright.gpu_image.services.pull import PruneResult, PullResult
from launchwright.gpu_image.services.recipes import RELEASE_ARG
from launchwright.gpu_image.settings import HEALTH_INTERVAL, RESTART_TIMEOUT, GpuImageSettings
from launchwright.kernel import DEV_RELEASE, LaunchwrightError, Settings
from launchwright.storage import StorageManager, StorageSettings

SECTION = "gpu-image"
#: Error codes that mean "refused", exit code 1. Every other error is bad input, exit code 2.
REFUSED = frozenset(
    {
        "gpu-image.guard.refused",
        "gpu-image.pull.disk",
        "gpu-image.pull.missing",
        "gpu-image.pull.busy",
        "gpu-image.update.busy",
        "gpu-image.overlay.digest",
        "gpu-image.overlay.refused",
        "gpu-image.overlay.missing",
        "gpu-image.overlay.code",
        "gpu-image.broker.denied",
        "gpu-image.broker.unreachable",
        "gpu-image.broker.reply",
        "gpu-image.docker.failed",
        "gpu-image.docker.not_found",
    }
)
#: The env key that the host agent sets for its update command: the code to take.
TARGET_CODE = "LW_TARGET_CODE"
VARIANTS = ("trusted", "untrusted")


def build(
    images: GpuImages,
    targets: Sequence[str] | None = None,
    *,
    push: bool = False,
    variant: str | None = None,
    cache_from: Sequence[str] = (),
    cache_to: Sequence[str] = (),
) -> list[BuildResult]:
    """Build, guard and (with ``push``) push the images of the targets."""
    return images.build(
        targets, push=push, variant=variant, cache_from=cache_from, cache_to=cache_to
    )


def pull(
    images: GpuImages, target: str, *, wait: bool = False, variant: str | None = None
) -> PullResult:
    """Pull the image of the tree for one target, with the disk floor and a prune."""
    return images.pull(target, wait=wait, variant=variant)


def update(images: GpuImages, target: str) -> OverlayRef:
    """Publish the code overlay of the tree for one target."""
    return images.publish(target)


def prune(images: GpuImages, targets: Sequence[str] | None = None) -> dict[str, PruneResult]:
    """Drop older image tags of the targets."""
    return images.prune(targets)


def _passes(argv: list[str], timeout: float, cwd: Path | None = None) -> bool:
    """True when the command exits 0 within ``timeout`` seconds. A late command is killed."""
    try:
        done = subprocess.run(
            argv, cwd=cwd, stdin=subprocess.DEVNULL, check=False, timeout=timeout
        )
    except subprocess.TimeoutExpired:
        return False
    return done.returncode == 0


def command_restart(
    command: str | None, *, timeout: float = RESTART_TIMEOUT
) -> tuple[Callable[[], None], Callable[[], bool]]:
    """A restart hook that runs ``command``, and a probe that says whether the last run passed.
    A run past ``timeout`` seconds is killed and counts as failed."""
    state = {"ok": True}

    def restart() -> None:
        if command is None:
            return
        state["ok"] = _passes(shlex.split(command), timeout)

    return restart, lambda: state["ok"]


def command_health(
    command: str | None,
    seconds: float,
    *,
    restarted: Callable[[], bool] = lambda: True,
    interval: float = HEALTH_INTERVAL,
    clock: Callable[[], float] = time.monotonic,
    sleep: Callable[[float], None] = time.sleep,
) -> Callable[[Path], bool]:
    """A health check that runs ``command`` in the release folder until it exits 0 or the time
    is up. No command: healthy when the restart passed. One run may take the time that is left,
    and at least ``interval`` seconds."""

    def health(release: Path) -> bool:
        if not restarted():
            return False
        if command is None:
            return True
        deadline = clock() + seconds
        while True:
            if _passes(shlex.split(command), max(deadline - clock(), interval), release):
                return True
            if clock() + interval > deadline:
                return False
            sleep(interval)

    return health


def _read_toml(path: str) -> dict[str, Any]:
    try:
        return tomllib.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, tomllib.TOMLDecodeError) as error:
        raise LaunchwrightError(
            "gpu-image.config.invalid", f"cannot read config {path}", context={"config": path}
        ) from error


def _release(args: argparse.Namespace, env: Mapping[str, str]) -> str:
    """The release id of a build: ``--release``, then ``LW_RELEASE``, then ``dev``."""
    if args.command != "build":
        return DEV_RELEASE
    return args.release or env.get(RELEASE_ARG, "").strip() or DEV_RELEASE


def _images(
    args: argparse.Namespace,
    docker: DockerClient | None,
    storage: StorageManager | None,
    env: Mapping[str, str],
) -> GpuImages:
    config = _read_toml(args.config) if args.config else {}
    section = dict(config.get(SECTION, {}))
    if args.root:
        section["root"] = args.root
    settings = Settings({**config, SECTION: section})
    parsed = settings.section(SECTION, GpuImageSettings)
    client = docker or DockerManager(parsed.docker.model_dump()).driver()
    release = _release(args, env)
    broker = parsed.broker
    host_update = args.command == "update" and args.host
    if broker is not None and (
        (host_update and broker.use == "always") or (storage is None and "storage" not in config)
    ):
        return GpuImages(parsed, client, release=release)
    store = storage or StorageManager(settings.section("storage", StorageSettings))
    return GpuImages(parsed, client, store, release=release)


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="lw-gpu", description="GPU images of a project")
    parser.add_argument("--config", help="TOML file with [gpu-image] and [storage] tables")
    parser.add_argument("--root", help="project root (gpu-image.root)")
    sub = parser.add_subparsers(dest="command", required=True)
    build_cmd = sub.add_parser("build", help="build, guard and push the target images")
    build_cmd.add_argument("targets", nargs="*", help="targets; every target when none is given")
    build_cmd.add_argument("--push", action="store_true", help="push base-<B> and img-<B>-<C>")
    build_cmd.add_argument("--variant", choices=VARIANTS, help="build this variant only")
    build_cmd.add_argument("--release", help=f"release id of image.json ({RELEASE_ARG}, dev)")
    build_cmd.add_argument(
        "--cache-from", action="append", default=[], metavar="REF", help="BuildKit cache source"
    )
    build_cmd.add_argument(
        "--cache-to", action="append", default=[], metavar="REF", help="BuildKit cache export"
    )
    pull_cmd = sub.add_parser("pull", help="pull the image of this tree (auto pull)")
    pull_cmd.add_argument("target")
    pull_cmd.add_argument("--variant", choices=VARIANTS, help="the variant of the target")
    pull_cmd.add_argument("--wait", action="store_true", help="wait for a running pull")
    update_cmd = sub.add_parser("update", help="publish the code overlay, or apply it on a host")
    update_cmd.add_argument("target", nargs="?", help="the target whose overlay to publish")
    update_cmd.add_argument("--host", action="store_true", help="apply the overlay on this host")
    update_cmd.add_argument("--host-root", help="release root of the host (gpu-image.host.root)")
    update_cmd.add_argument("--restart", help="command that restarts the service (re-exec hook)")
    update_cmd.add_argument("--health", help="command that exits 0 when the service is healthy")
    update_cmd.add_argument("--code", help=f"the code to take through the broker ({TARGET_CODE})")
    prune_cmd = sub.add_parser("prune", help="drop older img-* and base-* tags")
    prune_cmd.add_argument("targets", nargs="*", help="targets; every target when none is given")
    return parser


def _write_update(out: TextIO, result: UpdateResult) -> int:
    if result.status is UpdateStatus.ROLLED_BACK:
        out.write(
            f"rolled back from {result.previous} to {result.code or 'none'}: {result.reason}\n"
        )
        return 1
    out.write(f"{result.status} {result.code or 'none'}\n")
    return 0


def _run_build(args: argparse.Namespace, images: GpuImages, out: TextIO) -> int:
    built = build(
        images,
        args.targets or None,
        push=args.push,
        variant=args.variant,
        cache_from=args.cache_from,
        cache_to=args.cache_to,
    )
    for result in built:
        for line in result.report.lines():
            out.write(f"{line}\n")
        verb = "pushed" if result.pushed else "built"
        name = result.target if result.variant is None else f"{result.target} {result.variant}"
        out.write(f"{verb} {name} {result.tags.base_ref} {result.tags.image_ref}\n")
    return 0


def _run_pull(args: argparse.Namespace, images: GpuImages, out: TextIO) -> int:
    pulled = pull(images, args.target, wait=args.wait, variant=args.variant)
    for ref in pulled.prune.removed:
        out.write(f"removed {ref}\n")
    out.write(f"{pulled.mode} {pulled.ref}\n")
    if pulled.needs_overlay:
        out.write(f"code {pulled.tags.code} comes from an overlay or a mount\n")
    return 0


def _run_prune(args: argparse.Namespace, images: GpuImages, out: TextIO) -> int:
    for target, result in prune(images, args.targets or None).items():
        for ref in result.removed:
            out.write(f"removed {ref}\n")
        for ref in result.in_use:
            out.write(f"in use {ref}\n")
        out.write(f"pruned {target}: {len(result.removed)} removed, {len(result.kept)} kept\n")
    return 0


def _apply_host(
    args: argparse.Namespace,
    images: GpuImages,
    http: httpx.Client | None,
    env: Mapping[str, str],
) -> UpdateResult:
    """Take the overlay on this host: from storage, else through the broker."""
    identity = images.identity(args.host_root)
    host = images.settings.host
    restart, restarted = command_restart(args.restart, timeout=host.restart_seconds)
    health = command_health(
        args.health,
        host.health_seconds,
        restarted=restarted,
        interval=host.health_interval_seconds,
    )
    broker = images.settings.broker
    if broker is None or (images.storage is not None and broker.use != "always"):
        return images.apply(identity, restart=restart, health=health, root=args.host_root)
    code = args.code or env.get(TARGET_CODE)
    if not code:
        raise LaunchwrightError(
            "gpu-image.update.code",
            f"update --host through the broker needs --code or {TARGET_CODE}",
        )
    overlays = BrokerOverlays(broker.broker_url(env), broker.host_token(env), http=http)
    try:
        return images.apply_signed(
            identity, overlays, code, restart=restart, health=health, root=args.host_root
        )
    finally:
        if http is None:
            overlays.close()


def _run_update(
    args: argparse.Namespace,
    images: GpuImages,
    out: TextIO,
    http: httpx.Client | None,
    env: Mapping[str, str],
) -> int:
    if args.host:
        return _write_update(out, _apply_host(args, images, http, env))
    if not args.target:
        raise LaunchwrightError("gpu-image.update.target", "update needs a target or --host")
    ref = update(images, args.target)
    out.write(f"published {ref.target} {ref.base}/{ref.code} {ref.size} bytes {ref.key}\n")
    return 0


RUNS: dict[str, Callable[[argparse.Namespace, GpuImages, TextIO], int]] = {
    "build": _run_build,
    "pull": _run_pull,
    "prune": _run_prune,
}


def main(
    argv: Sequence[str] | None = None,
    *,
    out: TextIO | None = None,
    docker: DockerClient | None = None,
    storage: StorageManager | None = None,
    http: httpx.Client | None = None,
    env: Mapping[str, str] | None = None,
) -> int:
    """The console script ``lw-gpu``. Returns the exit code.

    Tests pass ``docker``, ``storage``, the ``http`` client of the broker and its URLs, and
    ``env`` in place of the process env.
    """
    args = _parser().parse_args(argv)
    stdout = out or sys.stdout
    variables = os.environ if env is None else env
    try:
        images = _images(args, docker, storage, variables)
        if args.command == "update":
            return _run_update(args, images, stdout, http, variables)
        return RUNS[args.command](args, images, stdout)
    except LaunchwrightError as error:
        sys.stderr.write(f"error {error.code}: {error.message}\n")
        return 1 if error.code in REFUSED else 2


if __name__ == "__main__":
    raise SystemExit(main())
