import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent.parent))
import pytest
from model2.engine import Engine
from model2.llm import LLM

def make_pdf(path, chapters):
    from reportlab.pdfgen import canvas
    c = canvas.Canvas(str(path))
    c.setFont("Helvetica", 24); c.drawString(60, 760, "My Science Book"); c.setFont("Helvetica", 14)
    c.drawString(60, 720, "Science Class 3"); c.showPage()
    for n, (title, head, lines) in enumerate(chapters, 1):
        c.setFont("Helvetica", 20); c.drawString(60, 740, f"Chapter {n}: {title}")
        c.setFont("Helvetica", 18); c.drawString(60, 690, head); c.setFont("Helvetica", 12)
        for i, line in enumerate(lines):
            c.drawString(60, 650 - i * 22, line)
        c.showPage()
    c.save()
    return Path(path).read_bytes()

PLANTS = [("Plants", "Parts of a plant", ["Plants have roots that drink water from the soil.",
           "Green leaves make food for the plant using sunlight.", "The stem carries water from the roots to the leaves."]),
          ("Water", "Sources of water", ["Rain fills our rivers and ponds with water.",
           "We must save water and keep rivers clean.", "Wells give water to many villages."])]
SPACE = [("Planets", "The solar system", ["Planets travel around the Sun in paths called orbits.",
          "Jupiter is the largest planet around the Sun.", "Mars is called the red planet by many people."])]

@pytest.fixture
def engine(tmp_path):
    return Engine(tmp_path / "data", llm_client=LLM(base_url="", model=""), vector_path=":memory:")

@pytest.fixture
def books(engine, tmp_path):
    ids = []
    for i, content in enumerate((PLANTS, SPACE)):
        bid = engine.create_book(make_pdf(tmp_path / f"{i}.pdf", content), f"{i}.pdf")
        assert engine.process(bid)["status"] == "ready", engine.store.book(bid)
        ids.append(bid)
    return ids
