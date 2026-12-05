"""``GpuImages``: build, pull, prune and overlay update of the targets of one project."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path

from launchwright.gpu_image.drivers.docker.contract import BuildRequest, DockerClient
from launchwright.gpu_image.settings import GpuImageSettings
from launchwright.kernel import DEV_RELEASE, RELEASE_ID, LaunchwrightError
from launchwright.storage import StorageDriver, StorageManager
from launchwright.weights import load_lock

from .broker import BrokerOverlays
from .guard import GuardPolicy, GuardReport, guard_image, refused
from .overlay import (
    OverlayRef,
    ReleaseHost,
    UpdateResult,
    pack_overlay,
    publish_overlay,
    read_pointer,
    storage_fetch,
)
from .pull import PruneResult, PullResult, prune, pull_image
from .recipes import RELEASE_ARG, Recipes, load_recipes, render_dockerfile
from .running import IMAGE_NAME, read_image_file
from .tags import ImageTags, image_tags
from .tree import code_tree
from .versions import service_version


@dataclass(frozen=True)
class BuildResult:
    target: str
    tags: ImageTags
    dockerfile: Path
    report: GuardReport
    pushed: bool


@dataclass(frozen=True)
class ImageIdentity:
    """What ``/opt/lw/image.json`` of an image says: its target and its base half."""

    target: str
    base: str


def read_identity(path: str | Path) -> ImageIdentity:
    """Read the ``image.json`` of an image. Raise ``gpu-image.identity.invalid`` when the file
    is missing or names no target and base hash."""
    file = Path(path)
    fields = read_image_file(file)
    if fields is None or "target" not in fields or "base" not in fields:
        raise LaunchwrightError(
            "gpu-image.identity.invalid",
            f"{file} names no target and base hash",
            context={"path": str(file)},
        )
    return ImageIdentity(fields["target"], fields["base"])


class GpuImages:
    """The image work of one project. ``storage`` is needed for overlays only. ``release`` is
    the release id of the build: it goes into ``image.json`` and into each overlay."""

    def __init__(
        self,
        settings: GpuImageSettings,
        docker: DockerClient,
        storage: StorageManager | None = None,
        *,
        release: str = DEV_RELEASE,
    ) -> None:
        if release != DEV_RELEASE and not RELEASE_ID.match(release):
            raise LaunchwrightError(
                "gpu-image.release.invalid",
                f"release '{release}' is not {DEV_RELEASE} or <build>-<sha7>",
                context={"release": release},
            )
        self.settings = settings
        self.docker = docker
        self.storage = storage
        self.release = release
        self.root = Path(settings.root).resolve()

    def recipes(self) -> Recipes:
        return load_recipes(self.root, self.settings.recipes)

    def _targets(self, recipes: Recipes, names: Sequence[str] | None) -> list[str]:
        chosen = list(names) if names else sorted(recipes.targets)
        if not chosen:
            raise LaunchwrightError(
                "gpu-image.target.none",
                f"{self.settings.recipes}/images.toml defines no target",
                context={"recipes": self.settings.recipes},
            )
        for name in chosen:
            recipes.target(name)
        return chosen

    def tags(self, target: str, recipes: Recipes | None = None) -> ImageTags:
        """The tags of ``target`` for the tree as it is now."""
        found = recipes or self.recipes()
        return image_tags(found, target, self.settings.code, self.settings.repository)

    def policy(self, recipes: Recipes, target: str) -> GuardPolicy:
        guard = self.settings.guard
        return GuardPolicy(
            trusted=recipes.target(target).trusted,
            threshold=guard.threshold_bytes,
            source_roots=tuple(guard.source_roots),
            app_packages=tuple(guard.app_packages),
            allow=tuple(guard.allow),
        )

    def dockerfile(self, recipes: Recipes, target: str, tags: ImageTags) -> Path:
        """Render the Dockerfile of a target to ``<out>/<target>.Dockerfile``."""
        text = render_dockerfile(
            recipes, target, self.settings.code, base_hash=tags.base, code_hash=tags.code
        )
        out = self.root / self.settings.out / f"{target}.Dockerfile"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(text, encoding="utf-8")
        return out

    def build(
        self, targets: Sequence[str] | None = None, *, push: bool = False
    ) -> list[BuildResult]:
        """Build ``base-<B>`` and ``img-<B>-<C>`` of each target, guard the image, then push.

        A refused image is never pushed: ``gpu-image.guard.refused`` carries the report.
        """
        recipes = self.recipes()
        results: list[BuildResult] = []
        for name in self._targets(recipes, targets):
            tags = self.tags(name, recipes)
            dockerfile = self.dockerfile(recipes, name, tags)
            self.docker.build(BuildRequest(self.root, dockerfile, (tags.base_ref,), target="deps"))
            self.docker.build(
                BuildRequest(
                    self.root,
                    dockerfile,
                    (tags.image_ref,),
                    target="image",
                    build_args={RELEASE_ARG: self.release},
                )
            )
            report = guard_image(self.docker, tags.image_ref, self.policy(recipes, name))
            if not report.ok:
                raise refused(report)
            if push:
                self.docker.push(tags.base_ref)
                self.docker.push(tags.image_ref)
            results.append(BuildResult(name, tags, dockerfile, report, push))
        return results

    def pull(self, target: str, *, wait: bool = False) -> PullResult:
        """Pull the image of the tree for ``target`` (auto pull)."""
        settings = self.settings
        return pull_image(
            self.docker,
            self.tags(target),
            lock=self.root / settings.lock_file,
            floor=settings.disk_floor,
            keep=settings.keep,
            local_tag=settings.local_tag,
            wait=wait,
        )

    def prune(self, targets: Sequence[str] | None = None) -> dict[str, PruneResult]:
        """Drop older tags of each target's repository. The tags of the tree stay."""
        recipes = self.recipes()
        results: dict[str, PruneResult] = {}
        for name in self._targets(recipes, targets):
            tags = self.tags(name, recipes)
            results[name] = prune(
                self.docker,
                tags.repository,
                protect=[tags.image_ref, tags.base_ref],
                keep=self.settings.keep,
            )
        return results

    def _overlay_driver(self) -> StorageDriver:
        if self.storage is None:
            raise LaunchwrightError(
                "gpu-image.overlay.storage", "an overlay needs the storage module"
            )
        return self.storage.driver(self.settings.overlay.driver)

    def publish(self, target: str) -> OverlayRef:
        """Pack the code tree of ``target`` and publish it as the overlay of its base half."""
        recipes = self.recipes()
        entries = code_tree(self.root, self.settings.code)
        tags = image_tags(
            recipes, target, self.settings.code, self.settings.repository, entries=entries
        )
        bytecode = self.settings.overlay.bytecode
        if not recipes.target(target).trusted and not bytecode:
            raise LaunchwrightError(
                "gpu-image.overlay.untrusted",
                f"target {target} is untrusted and gets no .py source; "
                "set gpu-image.overlay.bytecode = true",
                context={"target": target},
            )
        overlay = pack_overlay(
            self.root,
            entries,
            target=target,
            base=tags.base,
            code=tags.code,
            bytecode=bytecode,
            release=self.release,
        )
        return publish_overlay(self._overlay_driver(), self.settings.overlay.prefix, overlay)

    def host(self, identity: ImageIdentity, root: str | Path | None = None) -> ReleaseHost:
        """The release folders of this host."""
        return ReleaseHost(
            root or self.settings.host.root,
            target=identity.target,
            base=identity.base,
            health_seconds=self.settings.host.health_seconds,
        )

    def identity(self, root: str | Path | None = None) -> ImageIdentity:
        """The identity of the image this host runs, from ``<host root>/image.json``."""
        folder = Path(root or self.settings.host.root)
        return read_identity(folder / IMAGE_NAME)

    def service_version(self, service: str) -> str:
        """``<contract>-<weights12>-<code12>`` of a service of ``images.toml`` for this tree.

        The weight sets come from ``gpu-image.weightsLock``, read only when the service names
        a set.
        """
        recipes = self.recipes()
        named = recipes.service(service).weights
        lock = load_lock(self.root / self.settings.weights_lock) if named else None
        return service_version(recipes, service, lock)

    def apply(
        self,
        identity: ImageIdentity,
        *,
        restart: Callable[[], None],
        health: Callable[[Path], bool],
        root: str | Path | None = None,
    ) -> UpdateResult:
        """On a host: take the published overlay of this image's target and base."""
        driver = self._overlay_driver()
        ref = read_pointer(driver, self.settings.overlay.prefix, identity.target, identity.base)
        if ref is None:
            raise LaunchwrightError(
                "gpu-image.overlay.missing",
                f"no overlay is published for {identity.target}/{identity.base}",
                context={"target": identity.target, "base": identity.base},
            )
        return self.host(identity, root).update(
            ref, storage_fetch(driver), restart=restart, health=health
        )

    def apply_signed(
        self,
        identity: ImageIdentity,
        overlays: BrokerOverlays,
        code: str,
        *,
        restart: Callable[[], None],
        health: Callable[[Path], bool],
        root: str | Path | None = None,
    ) -> UpdateResult:
        """On a host with no store key: take overlay ``code`` through a broker-signed URL."""
        signed = overlays.resolve(identity.target, identity.base, code)
        return self.host(identity, root).update(
            signed.ref, lambda _ref: overlays.download(signed), restart=restart, health=health
        )
