"""Real-book test. Set M2_TEST_PDF to the Class 3 Odia PDF. Ground truth: its printed contents page (+12 page offset)."""
import os, shutil, glob
import pytest
from model2.teach import select_sections, plan_lesson

PDF = os.getenv("M2_TEST_PDF")
pytestmark = pytest.mark.skipif(not PDF, reason="set M2_TEST_PDF")
STARTS = [15, 31, 46, 59, 74, 84, 98, 112, 121, 135, 147, 161]

@pytest.fixture(scope="module")
def book(tmp_path_factory):
    from model2.engine import Engine
    from model2.llm import LLM
    e = Engine(tmp_path_factory.mktemp("odia"), llm_client=LLM(base_url="", model=""), vector_path=":memory:")
    bid = e.create_book(open(PDF, "rb").read(), "odia.pdf")
    cache = os.getenv("M2_OCR_CACHE")  # reuse page OCR; leave unset to OCR all 176 pages
    if cache:
        shutil.copytree(cache, e.store.book_dir(bid) / "pages")
    return e, e.process(bid, "ori")

def test_metadata_and_structure(book):
    b = book[1]
    assert b["status"] == "ready" and b["pages"] == 176
    assert b["class"] == 3 and b["subject"] == "Environmental Studies"
    assert len(b["units"]) == 4
    assert [c["start"] for c in b["chapters"]] == STARTS

def test_retrieval_and_lesson(book):
    e, b = book
    assert any(h["page"] <= 30 for h in e.index.search(b["id"], "ଲୁଚକାଳି କେମିତି ଖେଳାଯାଏ?"))
    assert e.index.search(b["id"], "ଚନ୍ଦ୍ରଯାନ ରକେଟ କେବେ ଉଡ଼ିଲା?") == []
    plan = plan_lesson(b, select_sections(b, ["ch1"]), 15, None, e.llm)
    assert plan["language"] == "or" and plan["steps"] and any(s["questions"] for s in plan["steps"])
