"""Every Python llm driver runs the contract suite of its kind, the real ones against the same
recorded HTTP fixtures as the TS drivers. No test calls a live service."""

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from launchwright.kernel.testing import contract_tests, define_contract
from launchwright.llm import (
    AnthropicChatDriver,
    DriverProfile,
    FakeChatDriver,
    GeminiChatDriver,
    LlamaCppChatDriver,
    OpenAiChatDriver,
    OpenAiCompatibleChatDriver,
)
from launchwright.llm.drivers.chat.contract import CHAT_SPEC_VERSION
from launchwright.llm.testing import (
    CHAT_CONTRACT,
    load_exchanges,
    recorded_profile,
)

HTTP = Path(__file__).parents[3] / "fixtures" / "http"


def profile(name: str, fixture: str, **extra: Any) -> DriverProfile:
    return recorded_profile(name, HTTP / f"{fixture}.json", **extra)


test_fake_chat = contract_tests(CHAT_CONTRACT, FakeChatDriver)

test_anthropic_chat = contract_tests(
    CHAT_CONTRACT, lambda: AnthropicChatDriver(profile("anthropic", "anthropic"))
)
test_openai_chat = contract_tests(
    CHAT_CONTRACT, lambda: OpenAiChatDriver(profile("openai", "openai"))
)
test_openai_responses_chat = contract_tests(
    CHAT_CONTRACT,
    lambda: OpenAiChatDriver(
        profile("openai", "openai-responses", provider_options={"openai": {"api": "responses"}})
    ),
)
test_compatible_chat = contract_tests(
    CHAT_CONTRACT,
    lambda: OpenAiCompatibleChatDriver(
        profile("deepseek", "openai", base_url="https://api.deepseek.com", binds_schema=False)
    ),
)
test_gemini_chat = contract_tests(
    CHAT_CONTRACT, lambda: GeminiChatDriver(profile("gemini", "gemini"))
)


class RecordedLlama:
    """A stand-in for ``llama_cpp.Llama`` that answers from the recorded chat completions of
    ``openai.json``. ``create_chat_completion`` of llama-cpp-python returns the same OpenAI shape,
    and its stream chunks carry no usage, so the stand-in drops the usage of each chunk. A recorded
    error status becomes the exception that the model raises."""

    def __init__(self, *, model_path: str, verbose: bool, **load: Any) -> None:
        self.exchanges = [
            e
            for e in load_exchanges(HTTP / "openai.json")
            if e["match"]["method"] == "POST" and e["match"]["path"] in ("/chat/completions", "")
        ]

    def create_chat_completion(self, **kwargs: Any) -> Any:
        body = json.dumps(kwargs, default=str)
        stream = bool(kwargs.get("stream"))
        for e in self.exchanges:
            if e["match"].get("bodyIncludes", "") not in body:
                continue
            r = e["response"]
            if int(r["status"]) != 200:
                raise RuntimeError(f"llama_decode returned {r['status']}")
            if not stream:
                return r["json"]
            return self._chunks(str(r["sse"]))
        raise LookupError(f"no recorded completion matches (body starts: {body[:120]})")

    @staticmethod
    def _chunks(sse: str) -> Iterator[dict[str, Any]]:
        for line in sse.splitlines():
            if not line.startswith("data: ") or line == "data: [DONE]":
                continue
            chunk = json.loads(line[len("data: ") :])
            chunk.pop("usage", None)
            yield chunk

    def tokenize(self, text: bytes, add_bos: bool = True, special: bool = False) -> list[int]:
        return list(range(len(text.split())))


# An in-process model answers no HTTP status, so the four HTTP status cases do not apply to it.
# The stream error case stays: a model error becomes an LlmError of kind server.
IN_PROCESS_CHAT_CONTRACT = define_contract(
    "chat",
    CHAT_SPEC_VERSION,
    [c for c in CHAT_CONTRACT.cases if not c.name.startswith("HTTP ")],
)
test_llama_cpp_chat = contract_tests(
    IN_PROCESS_CHAT_CONTRACT,
    lambda: LlamaCppChatDriver(DriverProfile(name="local"), factory=RecordedLlama),
)


def test_the_in_process_suite_leaves_out_only_the_http_status_cases() -> None:
    left_out = {c.name for c in CHAT_CONTRACT.cases} - {
        c.name for c in IN_PROCESS_CHAT_CONTRACT.cases
    }
    assert len(left_out) == 4
    assert all(name.startswith("HTTP ") for name in left_out)
