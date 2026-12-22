"""The base-model table: which trainers train a LoRA for a base model, and which loaders load it.

A key of the table is the ``base_model`` of a catalog row (``lora_base``). The values are data,
not code. ``bases`` in the ``lora`` section adds an entry or replaces one. The trainer options
follow the current releases of ai-toolkit and musubi-tuner. No entry is verified on real
hardware here: the tests run stub trainers.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any, Literal

from launchwright.kernel import LaunchwrightError

#: The trainer driver names that the table can name. ``fake`` trains every base.
TRAINERS = frozenset({"ai-toolkit", "musubi-tuner"})
#: The loader names that the table can name.
LOADERS = frozenset({"diffusers", "comfyui"})

Target = Literal["image", "video"]

#: The noise scheduler of a flow-matching base model.
DEFAULT_NOISE_SCHEDULER = "flowmatch"


@dataclass(frozen=True)
class MusubiArch:
    """The musubi-tuner scripts of one architecture.

    Each ``*_helpers`` pair is ``(flag, helper)``: the flag gets the path of the job helper of
    that name, for example ``("--vae", "vae")``.
    """

    latents: str
    text: str
    train: str
    network_module: str
    latents_helpers: tuple[tuple[str, str], ...] = ()
    text_helpers: tuple[tuple[str, str], ...] = ()
    train_helpers: tuple[tuple[str, str], ...] = ()


#: The musubi-tuner architectures. Module paths are under ``musubi_tuner``.
MUSUBI_ARCHS: Mapping[str, MusubiArch] = {
    "wan": MusubiArch(
        latents="wan_cache_latents",
        text="wan_cache_text_encoder_outputs",
        train="wan_train_network",
        network_module="networks.lora_wan",
        latents_helpers=(("--vae", "vae"),),
        text_helpers=(("--t5", "t5"),),
    ),
    "qwen_image": MusubiArch(
        latents="qwen_image_cache_latents",
        text="qwen_image_cache_text_encoder_outputs",
        train="qwen_image_train_network",
        network_module="networks.lora_qwen_image",
        latents_helpers=(("--vae", "vae"),),
        text_helpers=(("--text_encoder", "text_encoder"),),
        train_helpers=(("--vae", "vae"), ("--text_encoder", "text_encoder")),
    ),
    "hunyuan_video": MusubiArch(
        latents="cache_latents",
        text="cache_text_encoder_outputs",
        train="hv_train_network",
        network_module="networks.lora",
        latents_helpers=(("--vae", "vae"),),
        text_helpers=(("--text_encoder1", "text_encoder1"), ("--text_encoder2", "text_encoder2")),
    ),
}


@dataclass(frozen=True)
class LoraBase:
    """One base model.

    ``ai_toolkit`` is the ``model`` block of an ai-toolkit job, without ``name_or_path``.
    ``musubi`` holds ``arch`` (a key of ``MUSUBI_ARCHS``), and optional ``task`` and ``i2v``.
    ``noise_scheduler`` is ``train.noise_scheduler`` of an ai-toolkit job.
    """

    key: str
    target: Target
    trainers: frozenset[str]
    loaders: frozenset[str]
    ai_toolkit: Mapping[str, Any] = field(default_factory=dict)
    musubi: Mapping[str, Any] = field(default_factory=dict)
    noise_scheduler: str = DEFAULT_NOISE_SCHEDULER

    def musubi_arch(self) -> MusubiArch:
        name = self.musubi.get("arch")
        arch = MUSUBI_ARCHS.get(str(name))
        if arch is None:
            raise LaunchwrightError(
                "lora.base.unsupported",
                f"base model '{self.key}' has no musubi-tuner architecture",
                context={"base": self.key, "arch": name, "known": sorted(MUSUBI_ARCHS)},
            )
        return arch


def _base(
    key: str,
    target: Target,
    trainers: Iterable[str],
    loaders: Iterable[str] = ("diffusers", "comfyui"),
    *,
    ai_toolkit: Mapping[str, Any] | None = None,
    musubi: Mapping[str, Any] | None = None,
    noise_scheduler: str = DEFAULT_NOISE_SCHEDULER,
) -> LoraBase:
    return LoraBase(
        key,
        target,
        frozenset(trainers),
        frozenset(loaders),
        ai_toolkit or {},
        musubi or {},
        noise_scheduler,
    )


DEFAULT_BASES: Mapping[str, LoraBase] = {
    b.key: b
    for b in (
        _base("sd15", "image", ["ai-toolkit"], ai_toolkit={"arch": "sd1"}, noise_scheduler="ddpm"),
        _base("sdxl", "image", ["ai-toolkit"], ai_toolkit={"arch": "sdxl"}, noise_scheduler="ddpm"),
        _base("flux-dev", "image", ["ai-toolkit"], ai_toolkit={"arch": "flux", "quantize": True}),
        _base("flux2-dev", "image", ["ai-toolkit"], ai_toolkit={"arch": "flux2", "quantize": True}),
        _base(
            "qwen-image",
            "image",
            ["ai-toolkit", "musubi-tuner"],
            ai_toolkit={"arch": "qwen_image", "quantize": True},
            musubi={"arch": "qwen_image"},
        ),
        _base(
            "qwen-image-edit",
            "image",
            ["ai-toolkit"],
            ai_toolkit={"arch": "qwen_image_edit", "quantize": True},
        ),
        _base(
            "wan-2.1-t2v-14b",
            "video",
            ["ai-toolkit", "musubi-tuner"],
            ai_toolkit={"arch": "wan21", "quantize": True},
            musubi={"arch": "wan", "task": "t2v-14B"},
        ),
        _base(
            "wan-2.2-t2v-a14b",
            "video",
            ["ai-toolkit", "musubi-tuner"],
            ai_toolkit={"arch": "wan22_14b", "quantize": True},
            musubi={"arch": "wan", "task": "t2v-A14B"},
        ),
        _base(
            "wan-2.2-i2v-a14b",
            "video",
            ["musubi-tuner"],
            musubi={"arch": "wan", "task": "i2v-A14B", "i2v": True},
        ),
        _base("hunyuan-video", "video", ["musubi-tuner"], musubi={"arch": "hunyuan_video"}),
    )
}


class BaseTable:
    """The base-model table. ``check_trainer`` and ``check_loader`` raise on a mismatch."""

    def __init__(self, entries: Mapping[str, LoraBase] = DEFAULT_BASES) -> None:
        self.entries: dict[str, LoraBase] = dict(entries)

    @classmethod
    def with_overrides(cls, overrides: Mapping[str, Mapping[str, Any]]) -> BaseTable:
        """The default table plus entries from config ``lora.bases``."""
        entries = dict(DEFAULT_BASES)
        for key, raw in overrides.items():
            entries[key] = base_from_config(key, raw)
        return cls(entries)

    def keys(self) -> list[str]:
        return sorted(self.entries)

    def get(self, key: str) -> LoraBase:
        """The entry of ``key``. Raise ``lora.base.unknown``."""
        found = self.entries.get(key)
        if found is None:
            raise LaunchwrightError(
                "lora.base.unknown",
                f"no base model '{key}' in the base-model table; add it to config lora.bases",
                context={"base": key, "known": self.keys()},
            )
        return found

    def check_trainer(self, key: str, trainer: str) -> LoraBase:
        """Raise ``lora.base.unsupported`` unless ``trainer`` trains ``key``.

        ``fake`` trains every base."""
        base = self.get(key)
        if trainer != "fake" and trainer not in base.trainers:
            raise LaunchwrightError(
                "lora.base.unsupported",
                f"trainer '{trainer}' does not train base model '{key}'",
                context={"base": key, "trainer": trainer, "trainers": sorted(base.trainers)},
            )
        return base

    def check_loader(self, key: str, loader: str) -> LoraBase:
        """Raise ``lora.loader.unsupported`` unless ``loader`` loads a LoRA of ``key``."""
        base = self.get(key)
        if loader not in base.loaders:
            raise LaunchwrightError(
                "lora.loader.unsupported",
                f"loader '{loader}' does not load a LoRA of base model '{key}'",
                context={"base": key, "loader": loader, "loaders": sorted(base.loaders)},
            )
        return base

    def trainers_for(self, key: str) -> list[str]:
        return sorted(self.get(key).trainers)

    def loaders_for(self, key: str) -> list[str]:
        return sorted(self.get(key).loaders)


def base_from_config(key: str, raw: Mapping[str, Any]) -> LoraBase:
    """A ``LoraBase`` from a config entry (``target``, ``trainers``, ``loaders``, ``aiToolkit``,
    ``musubi``, ``noiseScheduler``). Raise ``lora.base.invalid`` for an unknown trainer, loader or
    target, and for a scheduler that is no name."""
    target = raw.get("target", "image")
    trainers = frozenset(raw.get("trainers", ()))
    loaders = frozenset(raw.get("loaders", ("diffusers", "comfyui")))
    problems: list[str] = []
    if target not in ("image", "video"):
        problems.append(f"target '{target}' is not image or video")
    if unknown := sorted(trainers - TRAINERS):
        problems.append(f"unknown trainers {unknown}")
    if unknown := sorted(loaders - LOADERS):
        problems.append(f"unknown loaders {unknown}")
    musubi = dict(raw.get("musubi", {}))
    if "musubi-tuner" in trainers and str(musubi.get("arch")) not in MUSUBI_ARCHS:
        problems.append(f"musubi.arch must be one of {sorted(MUSUBI_ARCHS)}")
    scheduler = raw.get("noiseScheduler", raw.get("noise_scheduler", DEFAULT_NOISE_SCHEDULER))
    if not isinstance(scheduler, str) or not scheduler:
        problems.append("noiseScheduler must be the name of a scheduler")
    if problems:
        raise LaunchwrightError(
            "lora.base.invalid",
            f"base model '{key}' in config lora.bases: {'; '.join(problems)}",
            context={"base": key, "problems": problems},
        )
    return LoraBase(
        key,
        target,
        trainers,
        loaders,
        dict(raw.get("aiToolkit", raw.get("ai_toolkit", {}))),
        musubi,
        scheduler,
    )
