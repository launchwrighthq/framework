from collections.abc import Iterator

import pytest
from launchwright.audit.services.diff import stored_diff
from launchwright.kernel.key_words import set_redact_lists


@pytest.fixture(autouse=True)
def project_lists() -> Iterator[None]:
    yield
    set_redact_lists()


def test_redacts_the_project_words_and_keeps_the_project_and_audit_allow_keys() -> None:
    set_redact_lists(words=["otp"], allow=["sort_key"])
    after = {"otpCode": "1", "sort_key": "name", "page_token": "p", "apiToken": "t"}
    _, stored = stored_diff(None, after, allow=["page_token"])
    assert stored == {
        "otpCode": "[redacted]",
        "sort_key": "name",
        "page_token": "p",
        "apiToken": "[redacted]",
    }
