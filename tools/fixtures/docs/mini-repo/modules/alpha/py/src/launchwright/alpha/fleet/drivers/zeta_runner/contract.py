"""The ``ZetaRunner`` driver kind. A runner starts a job on a machine.

It never logs a secret value.
"""

from typing import Protocol

from launchwright.kernel import Driver

ZETA_RUNNER_SPEC_VERSION = "3"

#: Capability: ``gpu`` starts a job on a GPU machine.
GPU = "gpu"
#: Capability: a job can stop itself with a key that the runner puts in it, and
#: ``revoke(label)`` takes the key back.
SELF_STOP = "selfStop"


class Job:
    """A job request."""


class ZetaRunner(Driver, Protocol):
    """The runner interface."""

    def start(self, job: Job) -> str: ...
