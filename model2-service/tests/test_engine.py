import json
import httpx
from fastapi.testclient import TestClient
from model2.api import create_app
from model2.llm import LLM
from model2.teach import evaluate, Classroom
from model2.rag import HashEmbedder

def start(client, book_id, **kw):
    r = client.post("/sessions", json={"book_id": book_id, "chapter_ids": ["ch1"], **kw})
    assert r.status_code == 200, r.text
    return r.json()["session_id"]

def to_question(client, sid):
    for _ in range(20):
        ev = client.post(f"/sessions/{sid}/next").json()
        if ev["type"] == "question":
            return ev
    raise AssertionError("no question")

def current_answer(client, sid):
    s = client.get(f"/sessions/{sid}").json()
    return s["plan"]["steps"][s["step"]]["questions"][0]["answer"]

def test_structure(engine, books):
    b = engine.store.book(books[0])
    assert [c["title"] for c in b["chapters"]] == ["Plants", "Water"]
    assert b["class"] == 3 and b["subject"] == "Science"
    assert b["chapters"][0]["sections"][0]["title"] == "Parts of a plant"

def test_books_never_mix(engine, books):
    plants, space = books
    assert engine.index.search(plants, "Which planet is the largest?") == []
    hits = engine.index.search(space, "Which planet is the largest?")
    assert hits and all(h["book_id"] == space for h in hits)

def test_interrupt_resumes_exact_position(engine, books):
    c = TestClient(create_app(engine))
    sid = start(c, books[0])
    seen = [c.post(f"/sessions/{sid}/next").json() for _ in range(3)]
    d = c.post(f"/sessions/{sid}/doubt", json={"text": "What do green leaves make?"}).json()
    assert d["grounded"] and "food" in d["text"] and d["answer_type"] == "related_passage"
    after = c.post(f"/sessions/{sid}/next").json()
    assert after["position"]["sentence"] == seen[-1]["position"]["sentence"] + 1

def test_off_book_doubt_is_refused(engine, books):
    c = TestClient(create_app(engine))
    sid = start(c, books[0])
    d = c.post(f"/sessions/{sid}/doubt", json={"text": "Who invented the telephone?"}).json()
    assert not d["grounded"] and d["sources"] == []

def test_answers_voice_recap_and_persistence(engine, books):
    c = TestClient(create_app(engine))
    sid = start(c, books[0])
    assert c.post(f"/sessions/{sid}/answer", json={"text": "x"}).status_code == 409
    to_question(c, sid)
    bad = c.post(f"/sessions/{sid}/voice", files={"audio": ("a.wav", b"RIFF")}).status_code
    assert bad == 422
    r = c.post(f"/sessions/{sid}/voice", files={"audio": ("a.wav", b"RIFF")}, data={"mock_text": current_answer(c, sid)}).json()
    assert r["event"]["evaluation"]["verdict"] == "correct"
    recap = c.post(f"/sessions/{sid}/recap").json()
    assert recap["score"] == {"asked": 1, "correct": 1}
    again = TestClient(create_app(engine)).get(f"/sessions/{sid}").json()
    assert again["state"] == "finished" and len(again["history"]) > 3

def test_wrong_answer_explained(engine, books):
    c = TestClient(create_app(engine))
    sid = start(c, books[0])
    to_question(c, sid)
    ev = c.post(f"/sessions/{sid}/answer", json={"text": "banana"}).json()
    assert ev["evaluation"]["verdict"] == "incorrect" and "The book says" in ev["text"]

def test_errors(engine, books):
    c = TestClient(create_app(engine))
    assert c.post("/books", files={"file": ("x.pdf", b"hello")}).status_code == 415
    assert c.get("/books/ffffffffffff").status_code == 404
    r = c.post("/sessions", json={"book_id": books[0], "chapter_ids": ["ch1"], "language": "or"})
    assert r.status_code == 422 and "LLM" in r.text

def test_teacher_text_correction_reindexes(engine, books):
    c = TestClient(create_app(engine))
    text = "Cactus plants store water inside their thick green stems."
    assert c.put(f"/books/{books[0]}/sections/ch1.s1/text", json={"text": text}).status_code == 200
    assert engine.index.search(books[0], "Where do cactus plants store water?")

def test_llm_adapter_with_fake_server():
    """Contract test only: the server is simulated, no real model runs here."""
    def handler(req):
        body = {"verdict": "correct", "explanation": "Same meaning."}
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(body)}}]})
    llm = LLM("http://fake/v1", "m", transport=httpx.MockTransport(handler))
    q = {"question": "Why do plants need leaves?", "answer": "to make food", "evidence": "Leaves make food.", "type": "open"}
    assert evaluate(q, "they cook meals for the plant", "en", llm, HashEmbedder())["method"] == "llm"
    broken = LLM("http://fake/v1", "m", transport=httpx.MockTransport(lambda r: httpx.Response(500)))
    assert evaluate(q, "to make food for it", "en", broken, HashEmbedder())["needs_review"]

def test_recap_excludes_untaught_sentences():
    steps = [{"section_id": "ch1.s1", "title": "T", "pages": [1], "questions": [],
              "sentences": ["Short one here.", "This much longer untaught sentence has many distinct words inside."]}]
    room = Classroom(Classroom.new("x", {"language": "en", "title": "C", "steps": steps}), None, None)
    room.next(), room.next()  # intro, first sentence
    assert room.recap()["points"] == ["Short one here."]

def test_llm_api_key_is_sent_only_when_set(monkeypatch):
    seen = []
    def handler(req):
        seen.append(req.headers.get("authorization"))
        return httpx.Response(200, json={"choices": [{"message": {"content": "{}"}}]})
    for key in ("secret", ""):
        monkeypatch.setenv("LLM_API_KEY", key)
        LLM("http://fake/v1", "m", transport=httpx.MockTransport(handler)).json("s", "u")
    assert seen == ["Bearer secret", None]

def test_page_range_reads_only_those_pages(tmp_path):
    from reportlab.pdfgen import canvas
    from model2.engine import Engine
    p = tmp_path / "r.pdf"
    c = canvas.Canvas(str(p))
    for n in range(1, 7):
        for i in range(10):
            c.drawString(50, 760 - 20 * i, f"Page {n} line {i} says that every green plant needs clean water to live.")
        c.showPage()
    c.save()
    eng = Engine(tmp_path / "data", vector_path=":memory:")
    book = eng.process(eng.create_book(p.read_bytes(), "r.pdf", (3, 4)))
    assert book["status"] == "ready", book.get("error")
    assert book["pages"] == 2
    assert {n for s in book["chapters"][0]["sections"] for n in s["pages"]} == {3, 4}
    files = sorted(f.name for f in (eng.store.book_dir(book["id"]) / "pages").glob("*.json"))
    assert files == ["0003.json", "0004.json"]
    assert eng.process(eng.create_book(p.read_bytes(), "r.pdf", (5, 9)))["status"] == "failed"
