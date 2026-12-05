"""The kind contracts read from ``contracts/jobs/kinds/`` and their dispatch and boot checks."""

import json
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import BootError, LaunchwrightError
from launchwright.queue import KINDS_DIR, KindContract, KindContracts, RemoteJob, remote_job

TRANSCRIBE: dict[str, Any] = {
    "kind": "media.transcribe",
    "owner": "ai",
    "payload": {
        "type": "object",
        "required": ["videoId"],
        "properties": {"videoId": {"type": "string"}},
        "additionalProperties": False,
    },
}


def write_kind(root: Path, contract: dict[str, Any], name: str | None = None) -> Path:
    folder = root / KINDS_DIR
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (name or f"{contract['kind']}.json")).write_text(json.dumps(contract))
    return root


def loaded(root: Path) -> KindContracts:
    contracts = KindContracts.load(write_kind(root, TRANSCRIBE))
    assert contracts is not None
    return contracts


def test_gives_a_reference_with_the_kind_and_no_handler() -> None:
    assert remote_job("media.transcribe") == RemoteJob("media.transcribe")


def test_refuses_a_remote_kind_that_is_not_dotted_snake_case() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        remote_job("Transcribe")
    assert caught.value.code == "queue.job.kind"


def test_gives_none_for_a_project_with_no_kinds_folder(tmp_path: Path) -> None:
    assert KindContracts.load(tmp_path) is None


def test_reads_the_kind_owner_and_payload_of_a_contract(tmp_path: Path) -> None:
    assert loaded(tmp_path).get("media.transcribe") == KindContract(
        "media.transcribe", "ai", TRANSCRIBE["payload"]
    )


def test_refuses_a_file_whose_name_differs_from_its_kind(tmp_path: Path) -> None:
    write_kind(tmp_path, TRANSCRIBE, "media.other.json")
    with pytest.raises(LaunchwrightError) as caught:
        KindContracts.load(tmp_path)
    assert caught.value.code == "queue.kind.invalid"


def test_refuses_a_contract_file_with_no_owner(tmp_path: Path) -> None:
    write_kind(tmp_path, {"kind": "media.transcribe", "payload": {}})
    with pytest.raises(LaunchwrightError) as caught:
        KindContracts.load(tmp_path)
    assert caught.value.code == "queue.kind.invalid"


def test_passes_a_payload_that_the_contract_allows(tmp_path: Path) -> None:
    assert loaded(tmp_path).check_dispatch("media.transcribe", {"videoId": "v1"}, ["ai"]) is None


def test_refuses_a_kind_with_no_contract_file_as_unknown(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        loaded(tmp_path).check_dispatch("media.transcrib", {"videoId": "v1"}, ["ai"])
    assert caught.value.code == "queue.kind.unknown"


def test_refuses_a_payload_that_fails_the_contract_schema(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        loaded(tmp_path).check_dispatch("media.transcribe", {"videoId": 7}, ["ai"])
    assert caught.value.code == "queue.payload.invalid"


def test_refuses_a_kind_whose_owner_app_is_missing(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        loaded(tmp_path).check_dispatch("media.transcribe", {"videoId": "v1"}, ["api"])
    assert caught.value.code == "queue.kind.owner.missing"


def test_stops_an_owner_app_with_no_handler_for_its_kind(tmp_path: Path) -> None:
    with pytest.raises(BootError) as caught:
        loaded(tmp_path).check_worker("ai", ["queue.retention"])
    assert caught.value.code == "queue.kind.unhandled"


def test_stops_an_app_with_a_handler_for_a_kind_of_another_app(tmp_path: Path) -> None:
    with pytest.raises(BootError) as caught:
        loaded(tmp_path).check_worker("api", ["media.transcribe"])
    assert caught.value.code == "queue.kind.owner"


def test_passes_an_owner_app_that_handles_each_kind_it_owns(tmp_path: Path) -> None:
    assert loaded(tmp_path).check_worker("ai", ["media.transcribe", "queue.retention"]) is None
