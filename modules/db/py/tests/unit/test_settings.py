from launchwright.db import PURGE_CHUNK, DbSettings


def test_reads_the_delete_chunk_with_the_default_of_the_purge() -> None:
    url = "postgresql+psycopg://lw@localhost/app"
    assert DbSettings.model_validate({"url": url}).delete_chunk == PURGE_CHUNK
    assert DbSettings.model_validate({"url": url, "deleteChunk": 50}).delete_chunk == 50


def test_accepts_the_ts_key_rename_by_and_drops_it() -> None:
    url = "postgresql+psycopg://lw@localhost/app"
    tables = {"auth": {"users": "members"}}
    settings = DbSettings.model_validate({"url": url, "renameBy": "identity", "tables": tables})
    assert settings.tables == tables
    assert "renameBy" not in settings.model_dump(by_alias=True)
