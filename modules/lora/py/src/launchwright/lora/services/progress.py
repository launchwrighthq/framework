"""Progress lines of the trainers: tqdm bars with a step count and a loss.

ai-toolkit prints ``<job name>:  12%|#2        | 120/1000 [01:23<10:12,  1.43it/s, lr: 1.0e-04
loss: 4.123e-01]``. musubi-tuner prints ``steps:  10%|#         | 100/1000 [00:50<07:30,
2.00it/s, avr_loss=0.0812]``. Both write a new reading after a carriage return. Other bars, for
example a latent cache bar, have another prefix, so the parser skips them.
"""

from __future__ import annotations

import re

from launchwright.lora.drivers.trainer.contract import TrainProgress

STEPS = re.compile(r"\|\s*(?P<step>\d+)/(?P<total>\d+)\s*\[")
LOSS = re.compile(
    r"\b(?:avr_loss|loss)\s*[:=]\s*(?P<loss>[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)"
)


class ProgressParser:
    """Reads trainer lines that start with ``prefix``. ``feed`` returns a reading when the step
    or the loss changes. A reading without a loss keeps the last loss. A step lower than the
    last step is skipped, so the readings never go back."""

    def __init__(self, prefix: str) -> None:
        self.prefix = prefix
        self.last: TrainProgress | None = None

    def feed(self, line: str) -> TrainProgress | None:
        text = line.strip()
        if not text.startswith(self.prefix):
            return None
        steps = STEPS.search(text)
        if steps is None:
            return None
        step, total = int(steps["step"]), int(steps["total"])
        found = LOSS.search(text, steps.end())
        loss = float(found["loss"]) if found else (self.last.loss if self.last else None)
        reading = TrainProgress(step=step, total=total, loss=loss)
        if self.last is not None and (step < self.last.step or reading == self.last):
            return None
        self.last = reading
        return reading
