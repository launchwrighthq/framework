import pytest


@pytest.fixture
def inner(pytester: pytest.Pytester, monkeypatch: pytest.MonkeyPatch) -> pytest.Pytester:
    """A pytester for inner runs in a subprocess: serial, seed 1, strict as under ``lw test``, and
    no outer xdist worker id."""
    monkeypatch.delenv("PYTEST_XDIST_WORKER", raising=False)
    monkeypatch.delenv("PYTEST_XDIST_WORKER_COUNT", raising=False)
    monkeypatch.delenv("LW_TEST_DURATIONS", raising=False)
    monkeypatch.delenv("LW_TEST_LIVE", raising=False)
    monkeypatch.delenv("LW_TEST_RECORD_DIR", raising=False)
    monkeypatch.delenv("LW_TEST_BINARIES", raising=False)
    monkeypatch.setenv("LW_TEST_WORKERS", "0")
    monkeypatch.setenv("LW_TEST_SEED", "1")
    monkeypatch.setenv("LW_TEST_RUN", "1")
    return pytester
