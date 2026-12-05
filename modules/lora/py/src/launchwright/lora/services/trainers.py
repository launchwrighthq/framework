"""The manager of the ``trainer`` driver kind. Its config path is ``lora.trainer``."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any, ClassVar

from launchwright.kernel import DriverFactory, Manager, ManagerConfig
from launchwright.lora.drivers.trainer.ai_toolkit import AiToolkitTrainer
from launchwright.lora.drivers.trainer.contract import LoraTrainer
from launchwright.lora.drivers.trainer.fake import FakeTrainer
from launchwright.lora.drivers.trainer.musubi_tuner import MusubiTunerTrainer
from launchwright.lora.services.bases import DEFAULT_BASES, BaseTable
from launchwright.lora.settings import TrainerSettings


def _with_bases(cls: Callable[..., LoraTrainer], bases: BaseTable) -> DriverFactory[LoraTrainer]:
    def build(config: Mapping[str, Any]) -> LoraTrainer:
        return cls(config, bases=bases)

    return build


class TrainerManager(Manager[LoraTrainer]):
    """Builds the trainers. Each built-in trainer gets the base-model table of the settings."""

    kind = "lora.trainer"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "ai-toolkit": AiToolkitTrainer,
        "musubi-tuner": MusubiTunerTrainer,
        "fake": FakeTrainer,
    }

    def __init__(
        self, settings: TrainerSettings | Mapping[str, Any], bases: BaseTable | None = None
    ) -> None:
        parsed = (
            settings
            if isinstance(settings, TrainerSettings)
            else TrainerSettings.model_validate(settings)
        )
        super().__init__(ManagerConfig(default=parsed.default, drivers=parsed.drivers))
        self.bases = bases or BaseTable(DEFAULT_BASES)
        for name, cls in type(self).drivers.items():
            self._factories[name] = _with_bases(cls, self.bases)
