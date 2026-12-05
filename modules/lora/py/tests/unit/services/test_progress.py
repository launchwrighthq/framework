"""The progress parser of the trainer output."""

import pytest
from launchwright.lora import ProgressParser, TrainProgress


def test_progress_parser_reads_the_ai_toolkit_bar_and_skips_other_bars() -> None:
    parser = ProgressParser("style:")
    lines = [
        "Caching latents to disk: 100%|##########| 20/20 [00:01<00:00, 11.94it/s]",
        "style:   0%|          | 0/1000 [00:00<?, ?it/s]",
        "style:  12%|#2        | 120/1000 [01:23<10:12,  1.43it/s, lr: 1.0e-04 loss: 4.123e-01]",
        "style:  12%|#2        | 120/1000 [01:23<10:12,  1.43it/s, lr: 1.0e-04 loss: 4.123e-01]",
        "style:  13%|#3        | 130/1000 [01:30<10:05,  1.43it/s]",
        "style:  11%|#1        | 110/1000 [01:20<10:12,  1.43it/s, lr: 1.0e-04 loss: 1.0e-01]",
        "Saving at step 1000",
    ]
    readings = [r for line in lines if (r := parser.feed(line)) is not None]
    assert readings == [
        TrainProgress(0, 1000, None),
        TrainProgress(120, 1000, 0.4123),
        TrainProgress(130, 1000, 0.4123),
    ]
    assert readings[1].fraction == pytest.approx(0.12)


def test_progress_parser_reads_the_musubi_bar() -> None:
    parser = ProgressParser("steps:")
    assert parser.feed("100%|##########| 2/2 [00:00<00:00, 10.02it/s]") is None
    assert parser.feed("epoch 1/20") is None
    reading = parser.feed(
        "steps:  10%|#         | 100/1000 [00:50<07:30,  2.00it/s, avr_loss=0.0812]"
    )
    assert reading == TrainProgress(100, 1000, 0.0812)


# ai-toolkit
