import json
from collections.abc import Callable

import pytest
import respx
from launchwright.ai_media import (
    FakeGuardDriver,
    LocalClassifierGuardDriver,
    OpenAiCompatibleGuardDriver,
)
from launchwright.ai_media.drivers.image.fake import solid_png
from launchwright.ai_media.testing import GUARD_CONTRACT, SAFE_TEXT, UNSAFE_TEXT, raises
from launchwright.kernel.testing import contract_tests

Recorded = Callable[[str], respx.MockRouter]


@pytest.fixture(autouse=True)
def http_routes(recorded: Recorded) -> respx.MockRouter:
    return recorded("guard-openai.json")


def make_openai(**more: object) -> OpenAiCompatibleGuardDriver:
    return OpenAiCompatibleGuardDriver(
        {"baseUrl": "https://api.openai.test/v1", "apiKey": "sk-test-not-a-key", **more}
    )


test_fake = contract_tests(GUARD_CONTRACT, FakeGuardDriver)
test_openai = contract_tests(GUARD_CONTRACT, make_openai)
test_openai_text_only = contract_tests(GUARD_CONTRACT, lambda: make_openai(images=False))


def nsfw_model(data: bytes) -> list[tuple[str, float]]:
    """Stands in for an nsfw classifier: every test image is ``normal``."""
    return [("normal", 0.97), ("nsfw", 0.03)]


test_local_classifier = contract_tests(
    GUARD_CONTRACT,
    lambda: LocalClassifierGuardDriver(classifier_factory=lambda model, cfg: nsfw_model),
)


def test_openai_names_the_flagged_categories_with_scores() -> None:
    verdict = make_openai().check(UNSAFE_TEXT)
    assert verdict.categories == ("harassment", "harassment/threatening", "violence")
    assert verdict.scores["violence"] == 0.9541
    assert verdict.reason == "flagged: harassment, harassment/threatening, violence"


def test_a_threshold_blocks_a_category_the_service_did_not_flag() -> None:
    verdict = make_openai(thresholds={"violence": 0.000001}).check(SAFE_TEXT)
    assert not verdict.allowed
    assert verdict.categories == ("violence",)


def test_an_image_goes_as_a_data_url(http_routes: respx.MockRouter) -> None:
    make_openai().check(solid_png(8, 8, (0, 0, 0)))
    body = json.loads(http_routes.calls.last.request.content)
    assert body["model"] == "omni-moderation-latest"
    assert body["input"][0]["image_url"]["url"].startswith("data:image/png;base64,iVBOR")


def test_bytes_that_are_no_image_are_refused() -> None:
    raises("ai-media.input.invalid", lambda: make_openai().check(b"plain bytes"))


def test_fake_takes_its_own_blocked_words() -> None:
    fake = FakeGuardDriver({"blocked": {"spam": ["casino"]}})
    assert not fake.check("Best casino bonus").allowed
    assert fake.check(UNSAFE_TEXT).allowed
