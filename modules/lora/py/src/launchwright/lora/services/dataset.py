"""The dataset of one training run: 4 to 50 images, one caption each, the trigger word first.

``build_dataset`` writes a new dataset folder from images and captions. ``check_dataset`` checks
a folder that exists. Both give a ``Dataset`` with the sha256 and size of each image.
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from launchwright.kernel import LaunchwrightError

from ..drivers.trainer.contract import IMAGE_SUFFIXES

MIN_IMAGES = 4
MAX_IMAGES = 50
MAX_CAPTION = 2000


@dataclass(frozen=True)
class DatasetImage:
    """One input image: a file or its bytes, and its caption."""

    source: Path | bytes
    caption: str = ""


@dataclass(frozen=True)
class DatasetEntry:
    image: Path
    caption: str
    sha256: str
    size: int

    @property
    def format(self) -> str:
        return self.image.suffix.lstrip(".")


@dataclass(frozen=True)
class Dataset:
    folder: Path
    trigger_word: str
    entries: tuple[DatasetEntry, ...]


def dataset_error(message: str, **context: Any) -> LaunchwrightError:
    return LaunchwrightError("lora.dataset.invalid", f"dataset: {message}", context=context)


def image_format(head: bytes) -> str | None:
    """``png``, ``jpg`` or ``webp`` from the first 12 bytes of a file, else None."""
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if head.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "webp"
    return None


def check_trigger_word(word: str) -> str:
    if not word or re.search(r"[\s,]", word):
        raise dataset_error(
            "the trigger word must be one token with no space and no comma", field="trigger_word"
        )
    return word


def starts_with_trigger(caption: str, trigger_word: str) -> bool:
    return re.match(rf"{re.escape(trigger_word)}(?=$|[\s,])", caption) is not None


def caption_text(caption: str, trigger_word: str) -> str:
    """One line with the trigger word first. A caption without it gets ``<trigger>, `` in front."""
    text = " ".join(caption.split())
    if not text:
        return trigger_word
    return text if starts_with_trigger(text, trigger_word) else f"{trigger_word}, {text}"


def check_count(count: int) -> None:
    if not MIN_IMAGES <= count <= MAX_IMAGES:
        raise dataset_error(
            f"a dataset has {MIN_IMAGES} to {MAX_IMAGES} images, not {count}",
            field="images",
            count=count,
        )


def _read(source: Path | bytes, index: int) -> bytes:
    if isinstance(source, bytes):
        return source
    try:
        return source.read_bytes()
    except OSError as error:
        raise dataset_error(
            f"image {index} cannot be read", index=index, path=str(source)
        ) from error


def _entry(image: Path, caption: str, data: bytes) -> DatasetEntry:
    return DatasetEntry(image, caption, hashlib.sha256(data).hexdigest(), len(data))


def build_dataset(images: Sequence[DatasetImage], trigger_word: str, folder: Path) -> Dataset:
    """Write ``001.<format>`` and ``001.txt`` per image into ``folder``, which must be empty.

    Raise ``lora.dataset.invalid`` for a count outside 4 to 50, a file that is not a PNG, JPEG or
    WebP image, a duplicate image, a caption over 2000 characters, or a non-empty folder.
    """
    check_trigger_word(trigger_word)
    check_count(len(images))
    if folder.exists() and any(folder.iterdir()):
        raise dataset_error("the dataset folder is not empty", folder=str(folder))
    staged: list[tuple[str, bytes, str]] = []
    seen: set[str] = set()
    for index, image in enumerate(images):
        data = _read(image.source, index)
        kind = image_format(data[:12])
        if kind is None:
            raise dataset_error(f"image {index} is not PNG, JPEG or WebP", index=index)
        digest = hashlib.sha256(data).hexdigest()
        if digest in seen:
            raise dataset_error(f"image {index} is a duplicate", index=index, sha256=digest)
        seen.add(digest)
        caption = caption_text(image.caption, trigger_word)
        if len(caption) > MAX_CAPTION:
            raise dataset_error(f"caption {index} is over {MAX_CAPTION} characters", index=index)
        staged.append((kind, data, caption))
    folder.mkdir(parents=True, exist_ok=True)
    entries = []
    for number, (kind, data, caption) in enumerate(staged, start=1):
        path = folder / f"{number:03d}.{kind}"
        path.write_bytes(data)
        path.with_suffix(".txt").write_text(caption + "\n", encoding="utf-8")
        entries.append(_entry(path, caption, data))
    return Dataset(folder, trigger_word, tuple(entries))


def _caption_of(image: Path, trigger_word: str) -> str:
    caption_file = image.with_suffix(".txt")
    if not caption_file.is_file():
        raise dataset_error(f"image {image.name} has no caption file", file=image.name)
    caption = caption_file.read_text(encoding="utf-8").strip()
    if "\n" in caption or not starts_with_trigger(caption, trigger_word):
        raise dataset_error(
            f"caption of {image.name} must be one line that starts with the trigger word",
            file=caption_file.name,
        )
    return caption


def check_dataset(folder: Path, trigger_word: str) -> Dataset:
    """Check a dataset folder. Subfolders and files that are not images or captions are skipped.

    Raise ``lora.dataset.invalid`` for a count outside 4 to 50, an image with no caption, a caption
    with no image, two images with one stem, a caption that does not start with the trigger
    word, or an image file that is not a PNG, JPEG or WebP image.
    """
    check_trigger_word(trigger_word)
    if not folder.is_dir():
        raise dataset_error("the dataset folder does not exist", folder=str(folder))
    files = sorted(p for p in folder.iterdir() if p.is_file())
    images = [p for p in files if p.suffix.lower() in IMAGE_SUFFIXES]
    check_count(len(images))
    stems = [p.stem for p in images]
    doubled = sorted({s for s in stems if stems.count(s) > 1})
    if doubled:
        raise dataset_error("two images share one caption stem", stems=doubled)
    orphans = sorted(p.name for p in files if p.suffix == ".txt" and p.stem not in stems)
    if orphans:
        raise dataset_error("a caption file has no image", files=orphans)
    entries = []
    for image in images:
        data = image.read_bytes()
        if image_format(data[:12]) is None:
            raise dataset_error(f"{image.name} is not PNG, JPEG or WebP", file=image.name)
        entries.append(_entry(image, _caption_of(image, trigger_word), data))
    return Dataset(folder, trigger_word, tuple(entries))
