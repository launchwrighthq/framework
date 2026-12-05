"""Helpers of the overlay tests: a published overlay and restart and health hooks."""

from pathlib import Path

from launchwright.gpu_image import (
    OverlayRef,
    code_tree,
    pack_overlay,
    publish_overlay,
)
from launchwright.storage import FakeStorageDriver

B = "0123456789ab"
C1 = "c00000000001"
C2 = "c00000000002"


def overlay_ref(
    project: Path, code: str, *, bytecode: bool = False, storage: FakeStorageDriver | None = None
) -> tuple[OverlayRef, FakeStorageDriver]:
    driver = storage or FakeStorageDriver()
    overlay = pack_overlay(
        project, code_tree(project, ["src"]), target="gpu", base=B, code=code, bytecode=bytecode
    )
    return publish_overlay(driver, "gpu-overlays", overlay), driver


class Hooks:
    def __init__(self, healthy: bool = True) -> None:
        self.restarts = 0
        self.healthy = healthy
        self.checked: list[Path] = []

    def restart(self) -> None:
        self.restarts += 1

    def health(self, release: Path) -> bool:
        self.checked.append(release)
        return self.healthy
