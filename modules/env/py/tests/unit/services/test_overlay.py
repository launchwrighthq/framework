from launchwright.env.services.overlay import merge_overlay


def test_merges_objects_key_by_key_and_replaces_other_values() -> None:
    base = {"logs": {"levels": {"httpx": "warn"}, "drivers": ["log"]}, "metrics": {"on": True}}
    overlay = {"logs": {"default": "victorialogs", "drivers": ["victorialogs"]}, "metrics": 1}
    assert merge_overlay(base, overlay) == {
        "logs": {
            "levels": {"httpx": "warn"},
            "drivers": ["victorialogs"],
            "default": "victorialogs",
        },
        "metrics": 1,
    }


def test_leaves_both_inputs_unchanged() -> None:
    base = {"logs": {"levels": {"httpx": "warn"}}}
    overlay = {"logs": {"levels": {"httpx": "info"}}}
    assert merge_overlay(base, overlay) == overlay
    assert base == {"logs": {"levels": {"httpx": "warn"}}}
    assert overlay == {"logs": {"levels": {"httpx": "info"}}}
