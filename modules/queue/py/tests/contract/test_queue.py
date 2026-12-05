"""The queue contract on the fake driver."""

from launchwright.kernel.testing import contract_tests
from launchwright.queue import FakeQueueDriver
from launchwright.queue.testing import (
    QUEUE_AFFINITY_CONTRACT,
    QUEUE_CONTRACT,
    QUEUE_NOTIFY_CONTRACT,
    QUEUE_WAIT_CONTRACT,
)

test_fake_contract = contract_tests(QUEUE_CONTRACT, FakeQueueDriver)
test_fake_wait_contract = contract_tests(QUEUE_WAIT_CONTRACT, FakeQueueDriver)
test_fake_affinity_contract = contract_tests(QUEUE_AFFINITY_CONTRACT, FakeQueueDriver)
test_fake_notify_contract = contract_tests(QUEUE_NOTIFY_CONTRACT, FakeQueueDriver)
