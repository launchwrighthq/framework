"""The Python app of the playground: the FastAPI app on ``launchwright.http``, the generated tables,
the generated API client calls the catalogue routes, and the prompt folder passes the
format test. The snapshot check of the tables is in tests/guards/test_tables.py."""

import json

import httpx
import pytest
from fastapi.testclient import TestClient
from launchwright.llm.testing import prompt_file_tests
from playground_ai.api_client import ApiClient, ApiClientError
from playground_ai.main import PROMPTS, api
from playground_ai.tables import audit_log

test_prompt_file, test_prompt_call = prompt_file_tests(PROMPTS)


def test_the_renamed_audit_table_keeps_its_identifier() -> None:
    assert audit_log.name == "audit_events"


def test_the_api_answers_health_and_the_prompt_hash() -> None:
    with TestClient(api()) as client:
        assert client.get("/v1/health").json() == {"ok": True}
        answer = client.get("/v1/prompts/chat/reply").json()
        assert answer["name"] == "chat/reply"
        assert answer["task"] == "chat.reply"
        assert len(answer["hash"]) == 12


def test_the_generated_api_client_calls_the_catalogue_routes() -> None:
    seen: list[httpx.Request] = []

    def answer(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.method == "POST":
            return httpx.Response(201, json={"id": "n1", "title": "Hello"})
        return httpx.Response(403, json={"error": {"code": "rbac.denied", "message": "No."}})

    client = ApiClient(
        "https://api.test/",
        headers={"authorization": "Bearer t"},
        client=httpx.Client(transport=httpx.MockTransport(answer)),
    )
    created = client.v1.notes.create({"title": "Hello"}, idempotency_key="k1")
    assert created == {"id": "n1", "title": "Hello"}
    post = seen[-1]
    assert (post.method, str(post.url)) == ("POST", "https://api.test/v1/notes")
    assert json.loads(post.content) == {"title": "Hello"}
    assert post.headers["idempotency-key"] == "k1"
    assert post.headers["authorization"] == "Bearer t"

    with pytest.raises(ApiClientError) as refused:
        client.v2.notes_list.v2({"limit": 5})
    assert (refused.value.status, refused.value.code) == (403, "rbac.denied")
    assert str(seen[-1].url) == "https://api.test/v2/notes?limit=5"
