"""The image that a new machine of a pool runs.

A pool or its shape names the image. With a registry and a pool ``base``, an image without a
digest resolves through ``resolve_image`` of ``gpu-image``: ``img-<base>-<code>`` when the
registry has it, else ``base-<base>``, as ``<repository>@<digest>``. A host on ``base-<base>``
takes the code of the pool as an overlay at its first beat.
"""

from __future__ import annotations

import asyncio

from launchwright.gpu_image import Registry, resolve_image
from launchwright.kernel import LaunchwrightError

from ...placement.services.plan import Pool
from ..drivers.gpu_provider.contract import Shape


def repository_of(image: str) -> str:
    """The repository of ``<repository>[:<tag>]``. A port in the host is not a tag."""
    head, slash, last = image.rpartition("/")
    return f"{head}{slash}{last.split(':', 1)[0]}"


async def pool_image(pool: Pool, shape: Shape, registry: Registry | None) -> str:
    """The image reference that a create of ``pool`` sends."""
    image = pool.image or shape.image
    if not image:
        raise LaunchwrightError(
            "gpu.fleet.image",
            f"pool {pool.name} and shape {shape.name} name no image",
            context={"pool": pool.name, "shape": shape.name},
        )
    if registry is None or pool.base is None or "@" in image:
        return image
    repository = repository_of(image)
    found = await asyncio.to_thread(resolve_image, registry, repository, pool.base, pool.code)
    if found is None:
        raise LaunchwrightError(
            "gpu.fleet.image_unresolved",
            f"the registry has no image of base {pool.base} for pool {pool.name}",
            context={
                "pool": pool.name,
                "repository": repository,
                "base": pool.base,
                "code": pool.code,
            },
        )
    return found.ref
