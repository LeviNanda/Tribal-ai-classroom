import pytest
from reportlab.pdfgen import canvas
from model2.engine import Engine

NAMES = ["Mango Trees", "River Water", "Village Market"]
OFFSET = 4  # PDF page = printed page + 4

def make(path, headings=NAMES, scanned=False):
    c = canvas.Canvas(str(path))
    def page(title=None, body="notes", n=0):
        if title:
            c.setFont("Helvetica", 22); c.drawString(50, 780, title)
        c.setFont("Helvetica", 11)
        for i in range(9):
            c.drawString(50, 720 - 22 * i, f"Line {i} of page {n} tells children about {body} near their home.")
        c.showPage()
    page("My School Book", n=1)
    c.setFont("Helvetica", 14); c.drawString(50, 780, "Contents")
    for i, name in enumerate(NAMES):
        c.drawString(50, 730 - 30 * i, f"Chapter {i + 1}: {name} .......... {1 + 3 * i}")
    c.showPage()
    page(n=3); page(n=4)
    for i, name in enumerate(headings):
        page(f"Chapter {i + 1}: {name}" if name else None, NAMES[i], 5 + 3 * i)
        page(body=NAMES[i], n=6 + 3 * i); page(body=NAMES[i], n=7 + 3 * i)
    c.save()
    if scanned:
        import pypdfium2 as pdfium
        imgs = [p.render(scale=2).to_pil().convert("RGB") for p in pdfium.PdfDocument(str(path))]
        imgs[0].save(path, "PDF", resolution=144, save_all=True, append_images=imgs[1:])

def start(tmp_path, **kw):
    p = tmp_path / "b.pdf"
    make(p, **kw)
    eng = Engine(tmp_path / "data", vector_path=":memory:")
    book = eng.outline(eng.create_book(p.read_bytes(), "b.pdf"), "eng")
    return eng, book

@pytest.mark.parametrize("scanned", [False, True])
def test_finds_chosen_chapter_with_page_offset(tmp_path, scanned):
    eng, book = start(tmp_path, scanned=scanned)
    assert [(c["title"], c["printed"]) for c in book["outline"]] == list(zip(NAMES, [1, 4, 7]))
    book = eng.prepare_chapter(book["id"], 2)
    ch = book["chapters"][0]
    assert (ch["start"], ch["end"], book["gap"]) == (4 + OFFSET, 6 + OFFSET, OFFSET)
    last = eng.prepare_chapter(book["id"], 3)["chapters"][-1]
    assert (last["start"], last["end"]) == (7 + OFFSET, 9 + OFFSET)

def test_one_unread_heading_is_placed_by_the_confirmed_gap(tmp_path):
    eng, book = start(tmp_path, headings=["Mango Trees", None, "Village Market"])
    ch = eng.prepare_chapter(book["id"], 2)["chapters"][0]
    assert (ch["start"], ch["end"]) == (8, 10)

def test_no_readable_heading_asks_for_pages(tmp_path):
    eng, book = start(tmp_path, headings=[None, None, None])
    with pytest.raises(ValueError, match="Could not match"):
        eng.prepare_chapter(book["id"], 2)
    ch = eng.prepare_chapter(book["id"], 2, (8, 10))["chapters"][0]
    assert (ch["start"], ch["end"]) == (8, 10)
