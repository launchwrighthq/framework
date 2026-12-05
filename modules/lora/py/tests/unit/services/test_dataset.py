from pathlib import Path

import pytest
from launchwright.lora import MAX_IMAGES, MIN_IMAGES, DatasetImage, build_dataset, check_dataset
from launchwright.lora.testing import PNG, raises

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 16
WEBP = b"RIFF\x10\x00\x00\x00WEBPVP8 " + b"\x00" * 8


def images(count: int, caption: str = "a red car") -> list[DatasetImage]:
    return [DatasetImage(PNG + bytes([i]), caption) for i in range(count)]


def test_writes_one_caption_per_image_with_the_trigger_word_first(tmp_path: Path) -> None:
    sources = [
        DatasetImage(PNG, "a red car"),
        DatasetImage(JPEG, "lwstyle, a blue car"),
        DatasetImage(WEBP, ""),
        DatasetImage(PNG + b"\x01", "  two\nlines  "),
    ]
    dataset = build_dataset(sources, "lwstyle", tmp_path / "set")
    names = sorted(p.name for p in (tmp_path / "set").iterdir())
    assert names == [
        "001.png",
        "001.txt",
        "002.jpg",
        "002.txt",
        "003.txt",
        "003.webp",
        "004.png",
        "004.txt",
    ]
    captions = [(tmp_path / "set" / f"00{i}.txt").read_text() for i in range(1, 5)]
    assert captions == [
        "lwstyle, a red car\n",
        "lwstyle, a blue car\n",
        "lwstyle\n",
        "lwstyle, two lines\n",
    ]
    assert [e.format for e in dataset.entries] == ["png", "jpg", "webp", "png"]
    assert dataset.entries[1].size == len(JPEG)


def test_reads_an_image_from_a_file_path(tmp_path: Path) -> None:
    source = tmp_path / "in.png"
    source.write_bytes(PNG)
    sources = [DatasetImage(source, "x"), *images(3)[1:], DatasetImage(PNG + b"\x09", "y")]
    dataset = build_dataset(sources, "lwstyle", tmp_path / "set")
    assert dataset.entries[0].size == len(PNG)


@pytest.mark.parametrize("count", [MIN_IMAGES - 1, MAX_IMAGES + 1])
def test_refuses_a_count_outside_four_to_fifty(tmp_path: Path, count: int) -> None:
    error = raises(
        "lora.dataset.invalid", lambda: build_dataset(images(count), "lwstyle", tmp_path / "s")
    )
    assert error.context["count"] == count
    assert not (tmp_path / "s").exists()


def test_accepts_the_bounds_of_four_and_fifty_images(tmp_path: Path) -> None:
    assert len(build_dataset(images(MIN_IMAGES), "lw", tmp_path / "a").entries) == MIN_IMAGES
    assert len(build_dataset(images(MAX_IMAGES), "lw", tmp_path / "b").entries) == MAX_IMAGES


def test_refuses_a_file_that_is_not_an_image(tmp_path: Path) -> None:
    sources = [*images(3), DatasetImage(b"GIF89a-not-allowed", "x")]
    error = raises("lora.dataset.invalid", lambda: build_dataset(sources, "lw", tmp_path / "s"))
    assert error.context["index"] == 3


def test_refuses_a_duplicate_image(tmp_path: Path) -> None:
    sources = [*images(3), DatasetImage(PNG + bytes([1]), "again")]
    error = raises("lora.dataset.invalid", lambda: build_dataset(sources, "lw", tmp_path / "s"))
    assert error.context["index"] == 3


@pytest.mark.parametrize("word", ["", "two words", "a,b", " lead"])
def test_refuses_a_trigger_word_with_a_space_or_a_comma(tmp_path: Path, word: str) -> None:
    error = raises("lora.dataset.invalid", lambda: build_dataset(images(4), word, tmp_path / "s"))
    assert error.context["field"] == "trigger_word"


def test_refuses_a_folder_that_is_not_empty(tmp_path: Path) -> None:
    (tmp_path / "s").mkdir()
    (tmp_path / "s" / "old.png").write_bytes(PNG)
    raises("lora.dataset.invalid", lambda: build_dataset(images(4), "lw", tmp_path / "s"))


def test_check_dataset_reads_back_a_built_folder(tmp_path: Path) -> None:
    built = build_dataset(images(5), "lwstyle", tmp_path / "s")
    (tmp_path / "s" / "_latent_cache").mkdir()
    assert check_dataset(tmp_path / "s", "lwstyle") == built


def test_check_dataset_refuses_an_image_with_no_caption(tmp_path: Path) -> None:
    build_dataset(images(5), "lwstyle", tmp_path / "s")
    (tmp_path / "s" / "003.txt").unlink()
    error = raises("lora.dataset.invalid", lambda: check_dataset(tmp_path / "s", "lwstyle"))
    assert error.context["file"] == "003.png"


def test_check_dataset_refuses_a_caption_with_no_image(tmp_path: Path) -> None:
    build_dataset(images(5), "lwstyle", tmp_path / "s")
    (tmp_path / "s" / "009.txt").write_text("lwstyle, lost")
    error = raises("lora.dataset.invalid", lambda: check_dataset(tmp_path / "s", "lwstyle"))
    assert error.context["files"] == ["009.txt"]


def test_check_dataset_refuses_two_images_with_one_stem(tmp_path: Path) -> None:
    build_dataset(images(5), "lwstyle", tmp_path / "s")
    (tmp_path / "s" / "001.jpg").write_bytes(JPEG)
    error = raises("lora.dataset.invalid", lambda: check_dataset(tmp_path / "s", "lwstyle"))
    assert error.context["stems"] == ["001"]


def test_check_dataset_refuses_a_caption_without_the_trigger_word_first(tmp_path: Path) -> None:
    build_dataset(images(5), "lwstyle", tmp_path / "s")
    (tmp_path / "s" / "002.txt").write_text("a car, lwstyle")
    error = raises("lora.dataset.invalid", lambda: check_dataset(tmp_path / "s", "lwstyle"))
    assert error.context["file"] == "002.txt"


def test_check_dataset_refuses_a_trigger_word_that_only_prefixes_a_token(tmp_path: Path) -> None:
    build_dataset(images(5), "lw", tmp_path / "s")
    (tmp_path / "s" / "002.txt").write_text("lwstyle, a car")
    raises("lora.dataset.invalid", lambda: check_dataset(tmp_path / "s", "lw"))
