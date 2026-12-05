"""The lora.trainer contract on the fake trainer. The stub drivers run it in integration/."""

from launchwright.kernel.testing import contract_tests
from launchwright.lora import FakeTrainer
from launchwright.lora.testing import TRAINER_CONTRACT

test_fake = contract_tests(TRAINER_CONTRACT, FakeTrainer)
