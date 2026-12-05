"""The dishka provider of launchwright-ai-media."""

from __future__ import annotations

from typing import TYPE_CHECKING

from dishka import Scope, provide
from launchwright.ai_media.services.media import AiMedia
from launchwright.ai_media.settings import AiMediaSettings
from launchwright.kernel import BootError, Clock, LaunchwrightError, Provider, Settings

if TYPE_CHECKING:
    from launchwright.ai_media.services.ledger import MediaLedger

SECTION = "ai-media"


def media_ledger(settings: Settings, clock: Clock | None = None) -> MediaLedger | None:
    """The ledger of the ai-media calls, or None without a section ``llm``.

    It writes when the llm ledger writes: ``db.url`` is set and ``llm.ledger.enabled`` is on.
    It needs the ``ledger`` extra, which installs launchwright-llm.
    """
    if settings.get("llm") is None:
        return None
    try:
        from launchwright.llm import build_ledger

        from .services.ledger import MediaLedger
    except ImportError as e:
        raise BootError(
            "ai-media.ledger.extra",
            "the section llm is set, and ai-media writes its calls to the llm ledger: "
            "install launchwright-ai-media[ledger]",
            module="ai-media",
            key="llm.ledger.enabled",
        ) from e
    parts = build_ledger(settings, clock)
    if parts is None:
        return None
    sink, prices = parts
    return MediaLedger(sink, prices.price_for, clock=clock)


class AiMediaProvider(Provider):
    """Provides ``AiMedia`` at APP scope. Boot builds every configured driver and every driver
    that the model table names, so a missing key fails before the first call."""

    name = "ai-media"
    section = SECTION
    settings_model = AiMediaSettings
    scope = Scope.APP

    def boot(self, settings: Settings) -> None:
        try:
            AiMedia(settings.section(SECTION, AiMediaSettings)).check_drivers()
        except BootError as e:
            raise BootError(e.code, e.reason, module=self.name, key=e.key, context=e.context) from e
        except LaunchwrightError as e:
            key = f"{SECTION}.modelsFile" if e.code == "ai-media.models.invalid" else None
            raise BootError(e.code, e.message, module=self.name, key=key, context=e.context) from e
        media_ledger(settings)

    @provide
    def media(self, settings: Settings, clock: Clock) -> AiMedia:
        return AiMedia(
            settings.section(SECTION, AiMediaSettings), ledger=media_ledger(settings, clock)
        )
