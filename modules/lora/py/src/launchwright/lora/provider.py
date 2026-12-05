"""The dishka provider of launchwright-lora."""

from __future__ import annotations

from dishka import Scope, provide
from launchwright.kernel import BootError, LaunchwrightError, Provider, Settings
from launchwright.lora.services.bases import BaseTable
from launchwright.lora.services.catalog import LoraCatalog
from launchwright.lora.services.trainers import TrainerManager
from launchwright.lora.services.training import LoraTraining
from launchwright.lora.settings import LoraSettings
from launchwright.storage import StorageManager
from sqlalchemy.ext.asyncio import AsyncEngine

SECTION = "lora"


class LoraProvider(Provider):
    """Provides ``BaseTable``, ``LoraCatalog``, ``TrainerManager`` and ``LoraTraining`` at APP
    scope. Boot builds the base-model table and every configured trainer, so a missing trainer
    binary or a bad ``bases`` entry fails before the first call."""

    name = "lora"
    requires = ("db", "storage")
    section = SECTION
    settings_model = LoraSettings
    scope = Scope.APP

    def boot(self, settings: Settings) -> None:
        parsed = settings.section(SECTION, LoraSettings)
        try:
            bases = BaseTable.with_overrides(parsed.bases)
        except LaunchwrightError as e:
            key = f"{SECTION}.bases.{e.context.get('base', '')}"
            raise BootError(e.code, e.message, module=self.name, key=key, context=e.context) from e
        try:
            TrainerManager(parsed.trainer, bases).check_drivers()
        except BootError as e:
            # The manager kind is ``lora.trainer``, so the key is already a full config path.
            raise BootError(e.code, e.reason, module=self.name, key=e.key, context=e.context) from e

    @provide
    def bases(self, settings: LoraSettings) -> BaseTable:
        return BaseTable.with_overrides(settings.bases)

    @provide
    def catalog(self, engine: AsyncEngine, settings: LoraSettings) -> LoraCatalog:
        return LoraCatalog(
            engine,
            settings.table,
            settings.max_limit,
            default_limit=settings.default_limit,
            version_attempts=settings.version_attempts,
        )

    @provide
    def trainers(self, settings: LoraSettings, bases: BaseTable) -> TrainerManager:
        return TrainerManager(settings.trainer, bases)

    @provide
    def training(
        self,
        trainers: TrainerManager,
        storage: StorageManager,
        catalog: LoraCatalog,
        settings: LoraSettings,
    ) -> LoraTraining:
        return LoraTraining(trainers, storage, catalog, settings.storage)
