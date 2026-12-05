"""``AiMedia``: the managers of every kind, the model table and calls by role."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import fields, replace
from typing import TYPE_CHECKING, Any

from launchwright.ai_media.drivers.guard.contract import Verdict
from launchwright.ai_media.drivers.image.contract import ImageParams
from launchwright.ai_media.drivers.image_edit.contract import ImageEditParams
from launchwright.ai_media.drivers.likeness.contract import Likeness, Modality
from launchwright.ai_media.drivers.stt.contract import Transcript
from launchwright.ai_media.drivers.talking.contract import TalkingParams
from launchwright.ai_media.drivers.tts.contract import AudioFormat
from launchwright.ai_media.drivers.video.contract import VideoParams
from launchwright.ai_media.services.inputs import MediaInput
from launchwright.ai_media.settings import AiMediaSettings, KindSettings
from launchwright.kernel import BootError, Driver, LaunchwrightError, ManagerConfig

from .errors import input_empty
from .managers import (
    FfmpegManager,
    GuardManager,
    ImageEditManager,
    ImageManager,
    KindManager,
    LikenessManager,
    SttManager,
    TalkingManager,
    TtsManager,
    VideoManager,
)
from .models import ModelChoice, ModelTable, TtsRegistry
from .served import ServedEngine
from .usage import MediaCall, MediaUse

if TYPE_CHECKING:
    from .ledger import MediaLedger


def _manager_config(kind: KindSettings, table: ModelTable, name: str) -> ManagerConfig:
    default = kind.default
    if default is None:
        role = table.find(name)
        default = role.driver if role is not None else ""
    return ManagerConfig(default=default, drivers=kind.drivers)


def _with_choice[P: (ImageParams, ImageEditParams, VideoParams, TalkingParams)](
    params: P, choice: ModelChoice
) -> P:
    """Fill the params that the caller left at None from the role. Other options go to extra."""
    names = {f.name for f in fields(params)}
    changes: dict[str, Any] = {}
    if params.model is None and choice.model is not None:
        changes["model"] = choice.model
    extra = dict(choice.options)
    for key in list(extra):
        if key in names and key != "extra":
            value = extra.pop(key)
            if getattr(params, key) is None:
                changes[key] = value
    if extra:
        changes["extra"] = {**extra, **params.extra}
    return replace(params, **changes) if changes else params


def _model_of(driver: Driver, model: str | None) -> str:
    """The model of a call: the given one, else the model of the driver config."""
    if model:
        return model
    own = getattr(driver, "model", None)
    return own if isinstance(own, str) else ""


class AiMedia:
    """The ai-media service. ``ffmpeg``, ``stt``, ``tts``, ``image``, ``image_edit``,
    ``video``, ``talking``, ``guard`` and ``likeness`` are the managers. The other methods pick
    the driver and the model from the model table. ``served`` gives a served engine by name.

    With ``ledger``, each call of ``transcribe``, ``synthesize``, ``generate_image`` and
    ``edit_image`` writes one ``llm_calls`` row."""

    def __init__(
        self,
        settings: AiMediaSettings | Mapping[str, Any],
        *,
        models: ModelTable | None = None,
        ledger: MediaLedger | None = None,
    ) -> None:
        parsed = (
            settings
            if isinstance(settings, AiMediaSettings)
            else AiMediaSettings.model_validate(dict(settings))
        )
        table = ModelTable.load(parsed.models_file) if parsed.models_file else ModelTable()
        table = table.merged(ModelTable.from_settings(parsed.models))
        if models is not None:
            table = table.merged(models)
        self.models = table
        self.voices = TtsRegistry(table.entries("tts"))
        self.ffmpeg = FfmpegManager(_manager_config(parsed.ffmpeg, table, "ffmpeg"))
        self.stt = SttManager(_manager_config(parsed.stt, table, "stt"))
        self.tts = TtsManager(_manager_config(parsed.tts, table, "tts"))
        self.image = ImageManager(_manager_config(parsed.image, table, "image"))
        self.image_edit = ImageEditManager(_manager_config(parsed.image_edit, table, "image_edit"))
        self.video = VideoManager(_manager_config(parsed.video, table, "video"))
        self.talking = TalkingManager(_manager_config(parsed.talking, table, "talking"))
        self.guard = GuardManager(_manager_config(parsed.guard, table, "guard"))
        self.likeness = LikenessManager(_manager_config(parsed.likeness, table, "likeness"))
        self._served = parsed.served
        self._engines: dict[str, ServedEngine] = {}
        self.ledger = ledger

    def _logged[T](
        self,
        kind: str,
        role: str,
        driver: Driver,
        model: str | None,
        request_chars: int,
        work: Callable[[], T],
        use: Callable[[T], MediaUse],
    ) -> T:
        """Run ``work``; with a ledger, write its row."""
        if self.ledger is None:
            return work()
        call = MediaCall(kind, role, driver.name, _model_of(driver, model), request_chars)
        return self.ledger.run(call, work, use)

    def managers(self) -> dict[str, KindManager[Any]]:
        return {
            "ffmpeg": self.ffmpeg,
            "stt": self.stt,
            "tts": self.tts,
            "image": self.image,
            "image_edit": self.image_edit,
            "video": self.video,
            "talking": self.talking,
            "guard": self.guard,
            "likeness": self.likeness,
        }

    def check_drivers(self) -> None:
        """Build every configured driver and every driver that the model table names.

        A missing config key or an unknown driver raises ``BootError`` with its key.
        """
        managers = self.managers()
        for manager in managers.values():
            manager.check_drivers()
        for choice in self.models:
            manager = managers[choice.kind]
            if choice.driver not in manager.known():
                raise BootError(
                    "kernel.driver.unknown",
                    f"model role {choice.kind}.{choice.role} names no {choice.kind} driver "
                    f"'{choice.driver}'",
                    key=f"ai-media.models.{choice.kind}.{choice.role}.driver",
                    context={"known": manager.known()},
                )
            manager.driver(choice.driver)

    def _role(self, kind: str, role: str) -> ModelChoice | None:
        found = self.models.find(kind, role)
        if found is None and role != "default":
            return self.models.get(kind, role)
        return found

    def transcribe(
        self,
        audio: MediaInput,
        *,
        language: str | None = None,
        role: str = "default",
        words: bool = False,
    ) -> Transcript:
        """Speech to text with the driver and model of the role ``stt.<role>``."""
        choice = self._role("stt", role)
        driver = self.stt.driver(choice.driver if choice is not None else None)
        model = choice.model if choice is not None else None

        def work() -> Transcript:
            if choice is None:
                return driver.transcribe(audio, language=language, words=words)
            return driver.transcribe(
                audio, language=language, model=model, words=words, options=choice.options
            )

        return self._logged("stt", role, driver, model, 0, work, _stt_use)

    def synthesize(
        self,
        text: str,
        *,
        language: str,
        voice: str | None = None,
        engine: str | None = None,
        audio_format: AudioFormat = "mp3",
    ) -> bytes:
        """Text to speech with the engine for ``(language, engine)``. ``voice`` replaces the
        voice of the engine. Without tts roles it uses the default tts driver."""
        if not self.voices:
            if engine is not None:
                raise LaunchwrightError(
                    "ai-media.tts.no_engine",
                    f"No tts engine '{engine}': the model table has no tts roles",
                    context={"language": language, "engine": engine},
                )
            if voice is None:
                raise input_empty("tts", "voice")
            given: str = voice
            plain = self.tts.driver()
            return self._logged(
                "tts",
                "default",
                plain,
                None,
                len(text),
                lambda: plain.synthesize(
                    text, voice=given, language=language, audio_format=audio_format
                ),
                lambda _: _tts_use(text),
            )
        choice = self.voices.resolve(language, engine)
        options = dict(choice.options)
        table_voice = options.pop("voice", None)
        chosen = voice or table_voice
        if not isinstance(chosen, str):
            raise input_empty("tts", "voice")
        picked: str = chosen
        driver = self.tts.driver(choice.driver)
        return self._logged(
            "tts",
            choice.role,
            driver,
            choice.model,
            len(text),
            lambda: driver.synthesize(
                text,
                voice=picked,
                language=language,
                model=choice.model,
                audio_format=audio_format,
                options=options,
            ),
            lambda _: _tts_use(text),
        )

    def generate_image(
        self, prompt: str, params: ImageParams | None = None, *, role: str = "default"
    ) -> bytes:
        """Text to image with the driver and model of the role ``image.<role>``."""
        choice = self._role("image", role)
        p = params or ImageParams()
        if choice is not None:
            p = _with_choice(p, choice)
        driver = self.image.driver(choice.driver if choice is not None else None)
        return self._logged(
            "image",
            role,
            driver,
            p.model,
            len(prompt),
            lambda: driver.generate(prompt, p),
            _one_image,
        )

    def generate_video(
        self, prompt: str, params: VideoParams | None = None, *, role: str = "default"
    ) -> bytes:
        """Text to video with the driver and model of the role ``video.<role>``."""
        choice = self._role("video", role)
        p = params or VideoParams()
        if choice is None:
            return self.video.driver().generate(prompt, p)
        return self.video.driver(choice.driver).generate(prompt, _with_choice(p, choice))

    def edit_image(
        self,
        image: MediaInput,
        prompt: str,
        params: ImageEditParams | None = None,
        *,
        role: str = "default",
    ) -> bytes:
        """Image edit with the driver and model of the role ``image_edit.<role>``."""
        choice = self._role("image_edit", role)
        p = params or ImageEditParams()
        if choice is not None:
            p = _with_choice(p, choice)
        driver = self.image_edit.driver(choice.driver if choice is not None else None)
        return self._logged(
            "image_edit",
            role,
            driver,
            p.model,
            len(prompt),
            lambda: driver.edit(image, prompt, p),
            _one_image,
        )

    def animate_talking(
        self,
        portrait: MediaInput,
        audio: MediaInput,
        params: TalkingParams | None = None,
        *,
        role: str = "default",
    ) -> bytes:
        """Talking video with the driver and model of the role ``talking.<role>``."""
        choice = self._role("talking", role)
        p = params or TalkingParams()
        if choice is None:
            return self.talking.driver().animate(portrait, audio, p)
        driver = self.talking.driver(choice.driver)
        return driver.animate(portrait, audio, _with_choice(p, choice))

    def served(self, name: str) -> ServedEngine:
        """The served engine ``served.<name>``. It does not start: call ``start``.

        Each call with one name gives the same engine, so ``stop`` ends the process that
        ``start`` spawned. The engine is local to this process: each replica runs its own.
        """
        engine = self._engines.get(name)
        if engine is not None:
            return engine
        settings = self._served.get(name)
        if settings is None:
            raise LaunchwrightError(
                "ai-media.served.unknown",
                f"No served engine '{name}'; add ai-media.served.{name}",
                context={"name": name, "known": sorted(self._served)},
            )
        engine = self._engines[name] = ServedEngine(name, settings)
        return engine

    def moderate(self, content: str | bytes, *, role: str = "default") -> Verdict:
        """A content check with the driver and model of the role ``guard.<role>``."""
        choice = self._role("guard", role)
        if choice is None:
            return self.guard.driver().check(content)
        return self.guard.driver(choice.driver).check(content, model=choice.model)

    def compare_likeness(
        self,
        reference: MediaInput,
        candidate: MediaInput,
        *,
        modality: Modality = "face",
        threshold: float | None = None,
    ) -> Likeness:
        """How much ``candidate`` looks or sounds like ``reference``, with the default driver."""
        return self.likeness.driver().compare(
            reference, candidate, modality=modality, threshold=threshold
        )


def _stt_use(transcript: Transcript) -> MediaUse:
    duration = transcript.duration
    audio_ms = round(duration * 1000) if duration is not None else None
    return MediaUse(response_chars=len(transcript.text), audio_ms=audio_ms)


def _tts_use(text: str) -> MediaUse:
    return MediaUse(chars=len(text))


def _one_image(_: bytes) -> MediaUse:
    return MediaUse(images=1)
