"""One manager per driver kind. The kind of a manager is its config path, ``ai-media.<kind>``."""

from __future__ import annotations

from typing import Any, ClassVar

from launchwright.ai_media.drivers.ffmpeg.contract import FfmpegDriver
from launchwright.ai_media.drivers.ffmpeg.fake import FakeFfmpegDriver
from launchwright.ai_media.drivers.ffmpeg.ffmpeg import FfmpegCliDriver
from launchwright.ai_media.drivers.guard.contract import GuardDriver
from launchwright.ai_media.drivers.guard.fake import FakeGuardDriver
from launchwright.ai_media.drivers.guard.local_classifier import LocalClassifierGuardDriver
from launchwright.ai_media.drivers.guard.openai_compatible import OpenAiCompatibleGuardDriver
from launchwright.ai_media.drivers.image.comfyui import ComfyUiImageDriver
from launchwright.ai_media.drivers.image.contract import ImageDriver
from launchwright.ai_media.drivers.image.diffusers import DiffusersImageDriver
from launchwright.ai_media.drivers.image.fake import FakeImageDriver
from launchwright.ai_media.drivers.image.gemini import GeminiImageDriver
from launchwright.ai_media.drivers.image.openai_compatible import OpenAiCompatibleImageDriver
from launchwright.ai_media.drivers.image_edit.comfyui import ComfyUiImageEditDriver
from launchwright.ai_media.drivers.image_edit.contract import ImageEditDriver
from launchwright.ai_media.drivers.image_edit.fake import FakeImageEditDriver
from launchwright.ai_media.drivers.image_edit.gemini import GeminiImageEditDriver
from launchwright.ai_media.drivers.image_edit.openai_compatible import (
    OpenAiCompatibleImageEditDriver,
)
from launchwright.ai_media.drivers.likeness.adaface import AdaFaceLikenessDriver
from launchwright.ai_media.drivers.likeness.contract import LikenessDriver
from launchwright.ai_media.drivers.likeness.fake import FakeLikenessDriver
from launchwright.ai_media.drivers.likeness.insightface import InsightFaceLikenessDriver
from launchwright.ai_media.drivers.stt.contract import SttDriver
from launchwright.ai_media.drivers.stt.fake import FakeSttDriver
from launchwright.ai_media.drivers.stt.faster_whisper import FasterWhisperDriver
from launchwright.ai_media.drivers.stt.openai_compatible import OpenAiCompatibleSttDriver
from launchwright.ai_media.drivers.stt.whisperx import WhisperXDriver
from launchwright.ai_media.drivers.talking.comfyui import ComfyUiTalkingDriver
from launchwright.ai_media.drivers.talking.contract import TalkingDriver
from launchwright.ai_media.drivers.talking.fake import FakeTalkingDriver
from launchwright.ai_media.drivers.tts.contract import TtsDriver
from launchwright.ai_media.drivers.tts.elevenlabs import ElevenLabsTtsDriver
from launchwright.ai_media.drivers.tts.fake import FakeTtsDriver
from launchwright.ai_media.drivers.tts.openai_compatible import OpenAiCompatibleTtsDriver
from launchwright.ai_media.drivers.video.comfyui import ComfyUiVideoDriver
from launchwright.ai_media.drivers.video.contract import VideoDriver
from launchwright.ai_media.drivers.video.fake import FakeVideoDriver
from launchwright.kernel import BootError, Driver, DriverFactory, LaunchwrightError, Manager


class KindManager[D: Driver](Manager[D]):
    """A manager whose default driver may be unset. Then only named drivers work."""

    def driver(self, name: str | None = None) -> D:
        if not (name or self.config.default):
            raise LaunchwrightError(
                "ai-media.kind.unconfigured",
                f"{self.kind} has no default driver; set {self.kind}.default or a default role",
                context={"key": f"{self.kind}.default"},
            )
        return super().driver(name)

    def known(self) -> list[str]:
        """The driver names that this manager can build."""
        return sorted(self._factories)

    def check_drivers(self) -> None:
        if self.config.default:
            super().check_drivers()
            return
        for name in self.config.drivers:
            if name not in self._factories:
                raise BootError(
                    "kernel.driver.unknown",
                    f"{self.kind} has no driver '{name}'",
                    module=self.kind,
                    key=f"{self.kind}.drivers.{name}",
                    context={"known": self.known()},
                )
            self.driver(name)


class FfmpegManager(KindManager[FfmpegDriver]):
    kind = "ai-media.ffmpeg"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "ffmpeg": FfmpegCliDriver,
        "fake": FakeFfmpegDriver,
    }


class SttManager(KindManager[SttDriver]):
    kind = "ai-media.stt"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "faster-whisper": FasterWhisperDriver,
        "whisperx": WhisperXDriver,
        "openai-compatible": OpenAiCompatibleSttDriver,
        "fake": FakeSttDriver,
    }


class TtsManager(KindManager[TtsDriver]):
    kind = "ai-media.tts"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "openai-compatible": OpenAiCompatibleTtsDriver,
        "elevenlabs": ElevenLabsTtsDriver,
        "fake": FakeTtsDriver,
    }


class ImageManager(KindManager[ImageDriver]):
    kind = "ai-media.image"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "diffusers": DiffusersImageDriver,
        "comfyui": ComfyUiImageDriver,
        "openai-compatible": OpenAiCompatibleImageDriver,
        "gemini": GeminiImageDriver,
        "fake": FakeImageDriver,
    }


class ImageEditManager(KindManager[ImageEditDriver]):
    kind = "ai-media.image_edit"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "comfyui": ComfyUiImageEditDriver,
        "openai-compatible": OpenAiCompatibleImageEditDriver,
        "gemini": GeminiImageEditDriver,
        "fake": FakeImageEditDriver,
    }


class VideoManager(KindManager[VideoDriver]):
    kind = "ai-media.video"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "comfyui": ComfyUiVideoDriver,
        "fake": FakeVideoDriver,
    }


class TalkingManager(KindManager[TalkingDriver]):
    kind = "ai-media.talking"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "comfyui": ComfyUiTalkingDriver,
        "fake": FakeTalkingDriver,
    }


class GuardManager(KindManager[GuardDriver]):
    kind = "ai-media.guard"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "openai-compatible": OpenAiCompatibleGuardDriver,
        "local-classifier": LocalClassifierGuardDriver,
        "fake": FakeGuardDriver,
    }


class LikenessManager(KindManager[LikenessDriver]):
    kind = "ai-media.likeness"
    drivers: ClassVar[dict[str, DriverFactory[Any]]] = {
        "insightface": InsightFaceLikenessDriver,
        "adaface": AdaFaceLikenessDriver,
        "fake": FakeLikenessDriver,
    }
