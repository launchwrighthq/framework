"""Settings section ``ai-media``. The keys are those of the TS config (``config.mts``)."""

from __future__ import annotations

from typing import Any, Literal

from launchwright.kernel import SectionModel
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel

#: The driver kinds of ai-media, in boot order.
KINDS = ("ffmpeg", "stt", "tts", "image", "image_edit", "video", "talking", "guard", "likeness")
#: The kinds that the model table can name.
MODEL_KINDS = ("stt", "tts", "image", "image_edit", "video", "talking", "guard")


class KindSettings(SectionModel):
    """One driver kind: the default driver and the config of each driver.

    Without ``default`` the kind takes the driver of the ``default`` role of the model table.
    A kind with neither is off: a call that needs its default driver fails.
    """

    model_config = ConfigDict(extra="forbid")

    default: str | None = Field(default=None, min_length=1)
    drivers: dict[str, dict[str, Any]] = {}


class ModelEntry(SectionModel):
    """One role of the model table: a driver, a model and options for the driver call.

    ``languages`` limits a ``tts`` role to some languages. ``extra`` holds the options of the
    driver call and passes through as it is.
    """

    model_config = ConfigDict(extra="forbid")

    driver: str = Field(min_length=1)
    model: str | None = Field(default=None, min_length=1)
    languages: list[str] = []
    extra: dict[str, Any] = {}


class ModelsSettings(SectionModel):
    """The model table: ``[<kind>.<role>]`` entries, for example ``[stt.default]``."""

    model_config = ConfigDict(extra="forbid")

    stt: dict[str, ModelEntry] = {}
    tts: dict[str, ModelEntry] = {}
    image: dict[str, ModelEntry] = {}
    image_edit: dict[str, ModelEntry] = {}
    video: dict[str, ModelEntry] = {}
    talking: dict[str, ModelEntry] = {}
    guard: dict[str, ModelEntry] = {}


class ServedSettings(SectionModel):
    """One served engine: a ``vllm serve`` or SGLang process with an OpenAI-compatible API.

    ``model`` is a Hugging Face id or a local folder. ``args`` goes to the server after the
    flags of the other keys. With ``family = "sglang"`` and no ``binary``, the binary is
    ``python``, which runs ``-m sglang.launch_server``.
    """

    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    family: Literal["vllm", "sglang"] = "vllm"
    model: str = Field(min_length=1)
    served_model_name: str | None = Field(default=None, min_length=1)
    binary: str = Field(default="vllm", min_length=1)
    host: str = Field(default="127.0.0.1", min_length=1)
    port: int = Field(default=8000, gt=0, le=65535)
    gpu_memory_utilization: float | None = Field(default=None, gt=0, le=1)
    max_model_len: int | None = Field(default=None, gt=0)
    tensor_parallel_size: int | None = Field(default=None, gt=0)
    dtype: str | None = Field(default=None, min_length=1)
    args: list[str] = []
    startup_timeout: float = Field(default=900.0, gt=0)
    poll_seconds: float = Field(default=2.0, ge=0)


class AiMediaSettings(SectionModel):
    """The section ``ai-media``: one entry per driver kind, the model table and the served
    engines by name.

    ``models`` holds the table inline. ``modelsFile`` names a TOML file with the same shape.
    An inline role replaces the role of the same name from the file.
    """

    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    ffmpeg: KindSettings = KindSettings()
    stt: KindSettings = KindSettings()
    tts: KindSettings = KindSettings()
    image: KindSettings = KindSettings()
    image_edit: KindSettings = KindSettings()
    video: KindSettings = KindSettings()
    talking: KindSettings = KindSettings()
    guard: KindSettings = KindSettings()
    likeness: KindSettings = KindSettings()
    models: ModelsSettings = ModelsSettings()
    models_file: str | None = Field(default=None, min_length=1)
    served: dict[str, ServedSettings] = {}
