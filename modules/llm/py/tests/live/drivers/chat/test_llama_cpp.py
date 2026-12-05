"""A real GGUF model through llama-cpp-python. It runs only with ``lw test --live llama-cpp``,
with llama-cpp-python installed and ``LW_TEST_GGUF`` naming the model file."""

import os

from launchwright.llm import ChatCall, DriverProfile, LlamaCppChatDriver, UserMessage
from launchwright.testing import live


@live("llama-cpp")
async def test_a_real_gguf_model_answers() -> None:
    gguf = os.environ["LW_TEST_GGUF"]
    d = LlamaCppChatDriver(
        DriverProfile("local", provider_options={"llama-cpp": {"load": {"n_ctx": 2048}}})
    )
    r = await d.chat(
        ChatCall(model=gguf, messages=[UserMessage("Say hello in one word.")], max_tokens=16)
    )
    assert r.text
