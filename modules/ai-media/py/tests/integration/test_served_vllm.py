import shutil
import socket
from pathlib import Path

import pytest
from launchwright.ai_media import ServedEngine, ServedSettings
from launchwright.ai_media.testing import raises
from launchwright.llm import (
    ChatCall,
    OpenAiCompatibleChatDriver,
    ProfileSettings,
    UserMessage,
    build_profile,
)

STUB = Path(__file__).resolve().parents[1] / "support" / "bin" / "vllm"


@pytest.fixture
def binary(tmp_path: Path) -> str:
    """A copy of the stub vllm in tmp_path: the guard runs a stub there with no host binary."""
    return str(shutil.copy2(STUB, tmp_path / "vllm"))


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def settings(model: str, binary: str) -> ServedSettings:
    return ServedSettings(
        model=model,
        served_model_name="chat",
        binary=binary,
        port=free_port(),
        poll_seconds=0.05,
        startup_timeout=60,
    )


def test_start_runs_vllm_until_it_serves_the_model_and_stop_ends_it(binary: str) -> None:
    with ServedEngine("chat", settings("Qwen/Qwen3-8B", binary)) as served:
        process = served.process
        assert process is not None
        assert process.poll() is None
        assert served.ready()
    assert process.poll() is not None
    assert served.process is None


def test_start_reports_a_server_that_exits_before_it_is_ready(binary: str) -> None:
    served = ServedEngine("chat", settings("crash", binary))
    error = raises("ai-media.served.exited", served.start)
    assert error.context["exit_code"] == 3


async def test_the_llm_profile_sends_a_chat_call_to_the_engine(binary: str) -> None:
    with ServedEngine("chat", settings("Qwen/Qwen3-8B", binary)) as served:
        profile = build_profile("local", ProfileSettings.model_validate(served.llm_profile()))
        model = profile.default_model
        assert model == "chat"
        assert profile.base_url == served.base_url
        driver = OpenAiCompatibleChatDriver(profile)
        call = ChatCall(model=model, messages=[UserMessage("Say hi")])
        result = await driver.chat(call)
    assert (result.text, result.model, result.stop_reason) == ("echo: Say hi", "chat", "end")
    assert result.usage.output_tokens == 3
