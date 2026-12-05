"""The ``diffusers`` image driver: a Hugging Face diffusers pipeline in this process.

It needs the extra ``launchwright-ai-media[diffusers]``. diffusers and torch load on the
first call, not at import. Each model loads once per driver.
"""

from __future__ import annotations

import io
from collections.abc import Callable, Mapping
from typing import Any

from launchwright.ai_media.services.config import DriverConfig
from launchwright.ai_media.services.errors import output_invalid
from launchwright.ai_media.services.extras import import_extra
from launchwright.ai_media.services.inputs import require_text
from launchwright.kernel import BaseDriver
from pydantic import Field

from .contract import IMAGE_SPEC_VERSION, ImageParams, check_size

#: ``(model id, config) -> a diffusers pipeline`` or an object of the same shape.
PipelineFactory = Callable[[str, "DiffusersConfig"], Any]
#: ``(seed, device) -> a torch.Generator``.
GeneratorFactory = Callable[[int, str], Any]


class DiffusersConfig(DriverConfig):
    """Config of the ``diffusers`` driver. ``model`` is a Hub id or a local folder."""

    model: str = Field(min_length=1)
    pipeline: str = Field(default="AutoPipelineForText2Image", min_length=1)
    device: str = "cuda"
    dtype: str = "bfloat16"
    steps: int | None = Field(default=None, gt=0)
    guidance: float | None = None
    cache_dir: str | None = None


def _module(name: str) -> Any:
    install = "pip install 'launchwright-ai-media[diffusers]'"
    return import_extra("diffusers", name, install, extra="diffusers")


def load_pipeline(model: str, config: DiffusersConfig) -> Any:
    """Load a pipeline with ``<pipeline>.from_pretrained`` and move it to the device."""
    torch = _module("torch")
    pipeline_class = getattr(_module("diffusers"), config.pipeline)
    pipe = pipeline_class.from_pretrained(
        model, torch_dtype=getattr(torch, config.dtype), cache_dir=config.cache_dir
    )
    return pipe.to(config.device)


def torch_generator(seed: int, device: str) -> Any:
    """A ``torch.Generator`` on the device, seeded."""
    return _module("torch").Generator(device=device).manual_seed(seed)


class DiffusersImageDriver(BaseDriver):
    """Text to image with diffusers. The factories replace the loaders, for tests."""

    def __init__(
        self,
        cfg: Mapping[str, Any] | None = None,
        *,
        pipeline_factory: PipelineFactory | None = None,
        generator_factory: GeneratorFactory | None = None,
    ) -> None:
        super().__init__("diffusers", IMAGE_SPEC_VERSION, ["seed", "negativePrompt"])
        self.config = DiffusersConfig.model_validate(dict(cfg or {}))
        self._load = pipeline_factory or load_pipeline
        self._generator = generator_factory or torch_generator
        self._pipelines: dict[str, Any] = {}

    def pipeline(self, model: str | None = None) -> Any:
        """The loaded pipeline of a model, or of the config ``model``."""
        chosen = model or self.config.model
        if chosen not in self._pipelines:
            self._pipelines[chosen] = self._load(chosen, self.config)
        return self._pipelines[chosen]

    def generate(self, prompt: str, params: ImageParams | None = None) -> bytes:
        text = require_text("image", "prompt", prompt)
        p = params or ImageParams()
        check_size("image", p.width, p.height)
        kwargs: dict[str, Any] = {"prompt": text, "width": p.width, "height": p.height}
        steps = p.steps or self.config.steps
        guidance = p.guidance if p.guidance is not None else self.config.guidance
        if steps is not None:
            kwargs["num_inference_steps"] = steps
        if guidance is not None:
            kwargs["guidance_scale"] = guidance
        if p.negative_prompt:
            kwargs["negative_prompt"] = p.negative_prompt
        if p.seed is not None:
            kwargs["generator"] = self._generator(p.seed, self.config.device)
        result = self.pipeline(p.model)(**kwargs, **p.extra)
        images = getattr(result, "images", None)
        if not images:
            raise output_invalid("image", self.name, "the pipeline gave no image")
        buffer = io.BytesIO()
        images[0].save(buffer, format="PNG")
        return buffer.getvalue()
