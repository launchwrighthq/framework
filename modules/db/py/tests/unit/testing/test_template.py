import hashlib

from launchwright.db.testing import database_names, database_url, database_user
from launchwright.kernel.testing import lane_number

CHECKOUT = "/home/dev/project"
SCHEMA = "abcd1234"


def test_gives_two_users_of_one_checkout_two_sets_of_names() -> None:
    alice = database_names(CHECKOUT, SCHEMA, "alice")
    bob = database_names(CHECKOUT, SCHEMA, "bob")
    assert alice.template != bob.template
    assert alice.worker(1) != bob.worker(1)


def test_hashes_the_text_user_at_checkout_into_the_first_name_part() -> None:
    owner = hashlib.sha256(f"alice@{CHECKOUT}".encode()).hexdigest()[:8]
    names = database_names(CHECKOUT, SCHEMA, "alice", 0)
    assert names.template == f"lwt_{owner}_{SCHEMA}_tpl"
    assert names.worker(3) == f"lwt_{owner}_{SCHEMA}_w3"


def test_gives_lane_0_names_when_lw_test_lane_is_unset() -> None:
    owner = hashlib.sha256(f"alice@{CHECKOUT}".encode()).hexdigest()[:8]
    names = database_names(CHECKOUT, SCHEMA, "alice", lane_number({}))
    assert names.worker(1) == f"lwt_{owner}_{SCHEMA}_w1"


def test_hashes_the_text_user_at_checkout_hash_lane_for_a_lane_from_1() -> None:
    owner = hashlib.sha256(f"alice@{CHECKOUT}#1".encode()).hexdigest()[:8]
    names = database_names(CHECKOUT, SCHEMA, "alice", 1)
    assert names.template == f"lwt_{owner}_{SCHEMA}_tpl"
    assert names.worker(1) != database_names(CHECKOUT, SCHEMA, "alice", 0).worker(1)


def test_reads_the_decoded_user_of_a_server_url() -> None:
    url = "postgresql+psycopg://dev%40box:secret@127.0.0.1:5432/postgres"
    assert database_user(url) == "dev@box"


def test_gives_the_empty_user_for_a_url_without_one() -> None:
    assert database_user("postgresql://127.0.0.1:5432/postgres") == ""


def test_gives_a_libpq_url_for_a_sqlalchemy_server_url() -> None:
    url = database_url("postgresql+psycopg://dev@127.0.0.1:5432/postgres", "lwt_ab_w1")
    assert url.split("?")[0] == "postgresql://dev@127.0.0.1:5432/lwt_ab_w1"
