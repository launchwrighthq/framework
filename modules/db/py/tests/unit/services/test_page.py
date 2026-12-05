import pytest
import sqlalchemy as sa
from launchwright.db import PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX, PageInput, page_window, paged
from launchwright.kernel import LaunchwrightError
from pydantic import ValidationError

items = sa.Table("items", sa.MetaData(), sa.Column("id", sa.Integer, primary_key=True))


def test_fills_the_first_page_and_the_default_size() -> None:
    page = PageInput()
    assert (page.page, page.page_size) == (1, PAGE_SIZE_DEFAULT)


def test_refuses_a_page_size_above_the_limit_on_the_page_size_field() -> None:
    with pytest.raises(ValidationError) as caught:
        PageInput.model_validate({"pageSize": PAGE_SIZE_MAX + 1})
    assert [e["loc"] for e in caught.value.errors()] == [("pageSize",)]


def test_turns_a_page_into_a_limit_and_an_offset() -> None:
    assert page_window(3, 20) == (20, 40)


def test_refuses_a_page_size_above_a_lower_limit() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        page_window(1, 51, max_size=50)
    assert caught.value.code == "db.page.invalid"


def test_refuses_page_zero_with_the_page_error() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        page_window(0, 10)
    assert caught.value.code == "db.page.invalid"


def test_limits_a_select_to_one_page() -> None:
    query = paged(sa.select(items), PageInput(page=2, page_size=3))
    compiled = query.compile(compile_kwargs={"literal_binds": True})
    assert str(compiled).endswith("LIMIT 3 OFFSET 3")
