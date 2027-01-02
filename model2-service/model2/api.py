import os, tempfile, threading
from typing import Optional
from fastapi import FastAPI, UploadFile, File, Form, HTTPException, BackgroundTasks, Depends, Header
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from .engine import Engine
from .teach import Classroom, select_sections, plan_lesson
from .stt import transcribe, STTError
from . import translate as translator
from . import h5_store
from . import section_classifier

class LessonRequest(BaseModel):
    book_id: str
    chapter_ids: list[str] = []
    section_ids: list[str] = []
    language: Optional[str] = Field(None, pattern="^(or|en|hi|sat)$")
    include_activities: bool = False

class Text(BaseModel):
    text: str = Field(min_length=1, max_length=2000)

class SectionText(BaseModel):
    text: str = Field(min_length=40, max_length=30000)

class Titles(BaseModel):
    """Teacher corrections: {chapter or section id: new title}."""
    titles: dict[str, str]

class TranslateRequest(BaseModel):
    texts: list[str] = Field(min_length=1, max_length=100)
    source_lang: str = "ory_Orya"
    target_lang: str = "sat_Olck"
    book_id: Optional[str] = None
    section_ids: list[str] = []

MAX_MB = int(os.getenv("M2_MAX_UPLOAD_MB", "200"))

def create_app(engine=None):
    eng = engine or Engine()
    lock = threading.Lock()  # one classroom mutation at a time
    ocr_lock = threading.Lock()

    def auth(x_api_key: Optional[str] = Header(None)):
        key = os.getenv("M2_API_KEY")
        if key and x_api_key != key:
            raise HTTPException(401, "Bad API key")

    app = FastAPI(title="Model 2 - Universal AI Teaching Intelligence Engine")

    @app.get("/health")
    def health():
        return {
            "ok": True,
            "service": "model2",
            "llm": eng.llm.status(),
            "translator": translator.status(eng.llm),
            "h5": h5_store.status(),
            "section_classifier": section_classifier.status(),
        }

    @app.post("/translate", dependencies=[Depends(auth)])
    def translate_endpoint(req: TranslateRequest):
        out = translator.translate_texts(req.texts, eng.llm, req.source_lang, req.target_lang)
        if out.get("translated") and req.book_id and req.section_ids:
            try:
                b = eng.store.book(req.book_id)
                tr_map = dict(zip(req.section_ids, out.get("texts") or []))
                h5_store.save_book_h5(eng.store.book_dir(req.book_id), b, translations=tr_map, embedder=eng.index.embedder)
            except Exception:
                pass
        return out

    @app.get("/books/{book_id}/h5", dependencies=[Depends(auth)])
    def book_h5_info(book_id: str):
        book(book_id)
        return h5_store.inspect_book_h5(eng.store.book_dir(book_id))

    @app.get("/books/{book_id}/export-h5", dependencies=[Depends(auth)])
    def book_h5_export(book_id: str):
        b = book(book_id)
        d = eng.store.book_dir(book_id)
        path = h5_store.h5_path(d)
        if not path.exists():
            h5_store.save_book_h5(d, b, embedder=eng.index.embedder)
        if not path.exists():
            raise HTTPException(404, "HDF5 file could not be generated")
        return FileResponse(str(path), media_type="application/x-hdf5", filename=f"{book_id}.h5")

    def book(book_id):
        try:
            return eng.store.book(book_id)
        except KeyError:
            raise HTTPException(404, "Unknown book")

    def process(book_id, lang):
        with ocr_lock:
            eng.process(book_id, lang)

    def read_outline(book_id, lang):
        print(f"[model2] starting outline book={book_id} lang={lang}", flush=True)
        with ocr_lock:
            out = eng.outline(book_id, lang)
        print(f"[model2] finished outline book={book_id} status={out.get('status')} error={out.get('error')}", flush=True)

    @app.post("/books/{book_id}/chapters/{number}/prepare", dependencies=[Depends(auth)])
    def prepare(book_id: str, number: int, first_page: Optional[int] = None, last_page: Optional[int] = None):
        book(book_id)
        if (first_page is None) != (last_page is None):
            raise HTTPException(422, "Give both first_page and last_page, or neither")
        try:
            with ocr_lock, lock:
                b = eng.prepare_chapter(book_id, number, (first_page, last_page) if first_page else None)
                if section_classifier.is_enabled():
                    for ch in b.get("chapters", []):
                        if int(ch.get("number") or 0) == number:
                            for s in ch.get("sections", []):
                                pred, conf = section_classifier.predict_kind(s.get("title"), s.get("text"))
                                if pred:
                                    s["kind"] = pred
                                    s["kind_source"] = f"classifier:{conf:.2f}"
                    eng.store.save_book(book_id, b)
                try:
                    h5_store.save_book_h5(eng.store.book_dir(book_id), b, embedder=eng.index.embedder)
                except Exception:
                    pass
        except ValueError as e:
            raise HTTPException(422, str(e))
        return next(c for c in b["chapters"] if c["number"] == number)

    @app.post("/books", status_code=202, dependencies=[Depends(auth)])
    def upload(bg: BackgroundTasks, file: UploadFile = File(...), ocr_lang: str = Form("auto"),
               first_page: Optional[int] = Form(None), last_page: Optional[int] = Form(None),
               chapters_first: bool = Form(False)):
        if ocr_lang not in ("auto", "ori", "eng", "hin", "ben", "tam", "tel"):
            raise HTTPException(422, "Unsupported ocr_lang")
        if (first_page is None) != (last_page is None) or (first_page is not None and not 1 <= first_page <= last_page):
            raise HTTPException(422, "Give both first_page and last_page, with 1 <= first_page <= last_page")
        data = file.file.read(MAX_MB * 1024 * 1024 + 1)
        if len(data) > MAX_MB * 1024 * 1024:
            raise HTTPException(413, "File too large")
        try:
            book_id = eng.create_book(data, file.filename or "book.pdf",
                                     (first_page, last_page) if first_page else None)
        except ValueError as e:
            raise HTTPException(415, str(e))
        bg.add_task(read_outline if chapters_first else process, book_id, ocr_lang)
        return {"book_id": book_id, "status": "processing"}

    @app.post("/books/{book_id}/reprocess", status_code=202, dependencies=[Depends(auth)])
    def reprocess(book_id: str, bg: BackgroundTasks):
        """Resume after a restart or failure; finished pages are reused."""
        book(book_id)
        bg.add_task(process, book_id, "auto")
        return {"book_id": book_id, "status": "processing"}

    @app.get("/books", dependencies=[Depends(auth)])
    def books():
        return [{k: b.get(k) for k in ("id", "filename", "title", "class", "subject", "language", "status")} for b in eng.store.books()]

    @app.get("/books/{book_id}", dependencies=[Depends(auth)])
    def structure(book_id: str, include_text: bool = False):
        b = book(book_id)
        if not include_text:
            for c in b.get("chapters", []):
                for s in c["sections"]:
                    s.pop("text", None)
        return b

    @app.patch("/books/{book_id}/titles", dependencies=[Depends(auth)])
    def rename(book_id: str, req: Titles):
        with lock:
            b = book(book_id)
            for c in b.get("chapters", []):
                c["title"] = req.titles.get(c["id"], c["title"])
                for s in c["sections"]:
                    s["title"] = req.titles.get(s["id"], s["title"])
            for c in b.get("outline", []):  # names can be fixed before a chapter is searched for
                c["title"] = req.titles.get(f"ch{c['number']}", c["title"])
            eng.store.save_book(book_id, b)
        return {"ok": True}

    @app.put("/books/{book_id}/sections/{section_id}/text", dependencies=[Depends(auth)])
    def correct_text(book_id: str, section_id: str, req: SectionText):
        """Teacher fixes OCR mistakes; the book is re-indexed."""
        with lock:
            b = book(book_id)
            found = [s for c in b.get("chapters", []) for s in c["sections"] if s["id"] == section_id]
            if not found:
                raise HTTPException(404, "Unknown section")
            found[0]["text"] = req.text
            b["chunks"] = eng.index.add_book(book_id, b)
            eng.store.save_book(book_id, b)
        return {"ok": True}

    @app.post("/sessions", dependencies=[Depends(auth)])
    def start(req: LessonRequest):
        b = book(req.book_id)
        if b["status"] != "ready":
            raise HTTPException(409, f"Book is {b['status']}")
        try:
            plan = plan_lesson(b, select_sections(b, req.chapter_ids, req.section_ids, req.include_activities),
                               req.language, eng.llm)
        except ValueError as e:
            raise HTTPException(422, str(e))
        s = Classroom.new(req.book_id, plan)
        eng.store.save_session(s)
        return {"session_id": s["id"], "plan": plan}

    def act(sid, fn):
        with lock:
            try:
                data = eng.store.session(sid)
            except KeyError:
                raise HTTPException(404, "Unknown session")
            try:
                out = fn(Classroom(data, eng.index, eng.llm))
            except ValueError as e:
                raise HTTPException(409, str(e))
            eng.store.save_session(data)
            return out

    @app.get("/sessions/{sid}", dependencies=[Depends(auth)])
    def get_session(sid: str):
        return act(sid, lambda c: c.d)

    @app.post("/sessions/{sid}/next", dependencies=[Depends(auth)])
    def next_(sid: str):
        return act(sid, lambda c: c.next())

    @app.post("/sessions/{sid}/answer", dependencies=[Depends(auth)])
    def answer(sid: str, req: Text):
        return act(sid, lambda c: c.answer(req.text))

    @app.post("/sessions/{sid}/doubt", dependencies=[Depends(auth)])
    def doubt(sid: str, req: Text):
        return act(sid, lambda c: c.doubt(req.text))

    @app.post("/sessions/{sid}/recap", dependencies=[Depends(auth)])
    def recap(sid: str):
        return act(sid, lambda c: c.recap())

    @app.post("/sessions/{sid}/voice", dependencies=[Depends(auth)])
    def voice(sid: str, audio: UploadFile = File(...), intent: str = Form("answer"), mock_text: Optional[str] = Form(None)):
        if intent not in ("answer", "doubt"):
            raise HTTPException(422, "intent must be answer or doubt")
        lang = act(sid, lambda c: c.d["plan"]["language"])
        data = audio.file.read(20 * 1024 * 1024 + 1)
        if len(data) > 20 * 1024 * 1024:
            raise HTTPException(413, "Audio too large")
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "a.wav")
            with open(path, "wb") as f:
                f.write(data)
            try:
                text = transcribe(path, lang, mock_text)
            except (STTError, ImportError) as e:
                raise HTTPException(422, str(e))
        return {"transcript": text, "event": act(sid, lambda c: getattr(c, intent)(text))}

    return app
