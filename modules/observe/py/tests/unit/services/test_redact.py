from collections.abc import Iterator
from dataclasses import dataclass

import pytest
from launchwright.kernel.key_words import set_redact_lists
from launchwright.observe import FakeLogDriver, LogRecord
from launchwright.observe.services.redact import redact, redact_text, secret_key_test
from pydantic import BaseModel


@pytest.fixture(autouse=True)
def project_lists() -> Iterator[None]:
    yield
    set_redact_lists()


@dataclass
class Creds:
    user: str
    password: str


class Model(BaseModel):
    api_key: str
    region: str


class Plain:
    def __init__(self) -> None:
        self.token = "t"
        self.name = "n"


def test_dataclass_fields_are_redacted() -> None:
    assert redact({"c": Creds("u", "p")}) == {"c": {"user": "u", "password": "[redacted]"}}


def test_pydantic_model_is_redacted() -> None:
    assert redact(Model(api_key="k", region="eu")) == {"api_key": "[redacted]", "region": "eu"}


def test_plain_object_stays_opaque() -> None:
    out = redact(Plain())
    assert isinstance(out, str)
    assert "token" not in out


def test_dataclass_repr_false_field_is_redacted() -> None:
    from dataclasses import field

    @dataclass
    class Conn:
        host: str
        dsn_value: str = field(repr=False)

    assert redact(Conn("h", "x")) == {"host": "h", "dsn_value": "[redacted]"}


def test_pydantic_secret_str_stays_masked() -> None:
    from pydantic import SecretStr

    class M(BaseModel):
        value: SecretStr

    assert "s3cr3t" not in str(redact(M(value=SecretStr("s3cr3t"))))


def test_header_pairs_are_redacted() -> None:
    headers = [("Authorization", "Bearer x"), ("Accept", "json")]
    assert redact({"headers": headers}) == {
        "headers": [["Authorization", "[redacted]"], ["Accept", "json"]]
    }


def test_deep_nesting_is_truncated() -> None:
    value: dict[str, object] = {}
    node = value
    for _ in range(50):
        child: dict[str, object] = {}
        node["n"] = child
        node = child
    assert "[truncated]" in str(redact(value))


@pytest.mark.parametrize("key", ["cookie", "x-api-key", "apiKey", "sessionId", "sentry_dsn"])
def test_wider_terms(key: str) -> None:
    assert redact({key: "v"}) == {key: "[redacted]"}


@pytest.mark.parametrize("key", ["cacheKey", "idempotency_key", "inputTokens", "author"])
def test_kept_keys(key: str) -> None:
    assert redact({key: "v"}) == {key: "v"}


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("login failed: password: hunter2", "login failed: password: [redacted]"),
        ("token=abc&user=bo", "token=[redacted]&user=bo"),
        ('{"apiKey": "k1", "region": "eu"}', '{"apiKey": "[redacted]", "region": "eu"}'),
        ("Authorization: Bearer xyz.abc sent", "Authorization: [redacted] sent"),
        ("bot token: 123456:AAH-x done", "bot token: [redacted] done"),
        ("inputTokens=12 at 12:00", "inputTokens=12 at 12:00"),
    ],
)
def test_redacts_the_value_of_a_secret_key_in_text(text: str, expected: str) -> None:
    assert redact_text(text) == expected


def test_redacts_text_with_the_given_terms() -> None:
    assert redact_text("pin=1234 token=t", ["pin"]) == "pin=[redacted] token=t"


def test_matches_a_term_of_three_words_in_a_row_and_keeps_a_key_of_the_allow_list() -> None:
    is_secret = secret_key_test(["card security code", "token"], allow=["token_count"])
    keys = ("cardSecurityCode", "card_code", "token_count", "TOKEN_COUNT", "token")
    assert [is_secret(k) for k in keys] == [True, False, False, False, True]


def test_adds_the_project_words_and_keeps_the_project_allow_keys() -> None:
    set_redact_lists(words=["otp"], allow=["session_id"])
    value = {"otpCode": "1", "session_id": "s", "password": "p"}
    assert redact(value) == {"otpCode": "[redacted]", "session_id": "s", "password": "[redacted]"}
    assert redact_text("otp=1 session_id=s") == "otp=[redacted] session_id=s"


def test_redacts_the_fields_of_a_log_line_with_the_project_lists() -> None:
    set_redact_lists(words=["otp"], allow=["session_id"])
    driver = FakeLogDriver()
    driver.write(LogRecord(level="info", msg="login", fields={"otp": "1", "session_id": "s"}))
    fields = driver.lines[0].fields
    assert (fields["otp"], fields["session_id"]) == ("[redacted]", "s")
