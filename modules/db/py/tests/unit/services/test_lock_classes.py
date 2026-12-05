from pathlib import Path

import pytest
from launchwright.db import LOCK_CLASSES, check_lock_classes, lock_class, read_lock_classes
from launchwright.db.testing.template import MIGRATION_LOCK
from launchwright.kernel import LaunchwrightError


def test_gives_every_lock_class_a_number_of_its_own() -> None:
    numbers = list(LOCK_CLASSES.values())
    assert len(set(numbers)) == len(numbers)


def test_keeps_the_payments_and_notify_classes_on_separate_numbers() -> None:
    payments = {lock_class("payments.proof"), lock_class("payments.charge")}
    assert lock_class("notify.dedupe") not in payments
    assert lock_class("notify.cap") not in payments


def test_refuses_two_classes_that_share_one_number() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        check_lock_classes({"payments.proof": 7, "notify.dedupe": 7})
    assert caught.value.code == "db.lock.duplicate"
    assert caught.value.context == {"number": 7, "classes": ["payments.proof", "notify.dedupe"]}


def test_refuses_a_class_name_without_a_module_part() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        check_lock_classes({"dedupe": 7})
    assert caught.value.code == "db.lock.invalid"


def test_names_the_file_when_the_registry_file_is_missing(tmp_path: Path) -> None:
    missing = tmp_path / "lock-classes.json"
    with pytest.raises(LaunchwrightError) as caught:
        read_lock_classes(missing)
    assert caught.value.code == "db.lock.read"
    assert caught.value.context == {"file": str(missing)}


def test_returns_the_number_that_the_template_build_locks() -> None:
    assert lock_class("db.migration") == MIGRATION_LOCK


def test_throws_for_a_class_name_the_registry_lacks() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        lock_class("notify.unknown")
    assert caught.value.code == "db.lock.unknown"
