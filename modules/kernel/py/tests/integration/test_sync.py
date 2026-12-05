import os
from collections.abc import Iterator

import pytest
from launchwright.kernel import SyncRunner, to_sync


class Counter:
    def __init__(self) -> None:
        self.count = 0

    async def bump(self) -> int:
        self.count += 1
        return self.count


@pytest.fixture
def runner() -> Iterator[SyncRunner]:
    r = SyncRunner()
    yield r
    r.close()


@pytest.mark.filterwarnings("ignore:This process .* is multi-threaded:DeprecationWarning")
def test_starts_a_new_loop_in_a_forked_child(runner: SyncRunner) -> None:
    view = to_sync(Counter(), runner=runner)
    assert view.bump() == 1
    read, write = os.pipe()
    pid = os.fork()
    if pid == 0:
        try:
            os.write(write, str(view.bump()).encode())
        finally:
            os._exit(0)
    os.close(write)
    _, status = os.waitpid(pid, 0)
    with os.fdopen(read) as answer:
        assert answer.read() == "2"
    assert os.waitstatus_to_exitcode(status) == 0
