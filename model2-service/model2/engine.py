"""One reusable engine for any book: ingest -> structure -> index."""
import os, uuid
from pathlib import Path
from . import ingest, structure, rag, llm, store, chapters

class Engine:
    def __init__(self, root=None, embedder=None, llm_client=None, vector_path=None):
        root = Path(root or os.getenv("M2_DATA", "data"))
        self.store = store.Store(root)
        self.index = rag.Index(vector_path or root / "qdrant", embedder)
        self.llm = llm_client or llm.LLM()

    def create_book(self, pdf_bytes, filename, page_range=None):
        if not pdf_bytes.startswith(b"%PDF"):
            raise ValueError("Not a PDF file")
        book_id = uuid.uuid4().hex[:12]
        self.store.save_book(book_id, {"id": book_id, "filename": Path(filename).name, "status": "processing",
                                       "page_range": list(page_range) if page_range else None})
        (self.store.book_dir(book_id) / "source.pdf").write_bytes(pdf_bytes)
        return book_id

    def process(self, book_id, lang="auto"):
        d, book = self.store.book_dir(book_id), self.store.book(book_id)
        try:
            rng = book.get("page_range")
            r = ingest.ingest(d / "source.pdf", d, lang, page_range=rng,
                              progress=lambda i, n: i % 10 or self.store.save_book(book_id, {**book, "progress": f"{i}/{n}"}))
            s = structure.build_range(r["pages"], r["lang"]) if rng else structure.build(r["pages"], r["lang"],
                                lambda n: ingest.banner_text(d / "source.pdf", n, r["lang"], d))
            s.update(id=book_id, page_range=rng, filename=book["filename"], language=r["lang"], pages=len(r["pages"]),
                     low_text_pages=[p["page"] for p in r["pages"] if p["low_text"]], status="ready")
            s["chunks"] = self.index.add_book(book_id, s)
        except Exception as e:
            s = {**book, "status": "failed", "error": f"{type(e).__name__}: {e}"}
        self.store.save_book(book_id, s)
        return s

    def outline(self, book_id, lang="auto"):
        """Reads only the front pages and lists the chapters."""
        d, book = self.store.book_dir(book_id), self.store.book(book_id)
        try:
            o = chapters.outline(d / "source.pdf", d, lang)
            book.update(o, id=book_id, chapters=[], status="outline" if o["outline"] else "needs_pages")
        except Exception as e:
            book.update(status="failed", error=f"{type(e).__name__}: {e}")
        self.store.save_book(book_id, book)
        return book

    def prepare_chapter(self, book_id, number, page_range=None):
        """Prepares one chapter. A chapter prepared earlier is reused, keeping teacher corrections."""
        d, book = self.store.book_dir(book_id), self.store.book(book_id)
        if "outline" not in book:
            raise ValueError("Read the chapter list of this book first")
        done = [c for c in book["chapters"] if c["number"] == number]
        if done and not page_range:
            return book
        new = chapters.prepare(d / "source.pdf", d, book, number, page_range)
        book["chapters"] = sorted([c for c in book["chapters"] if c["number"] != number] + [new],
                                  key=lambda c: c["number"])
        book["status"] = "ready"
        book["low_text_pages"] = sorted({n for c in book["chapters"] for n in range(c["start"], c["end"] + 1)
                                         if ingest.ingest(d / "source.pdf", d, book["language"], page_range=(n, n))["pages"][0]["low_text"]})
        book["chunks"] = self.index.add_book(book_id, book)
        self.store.save_book(book_id, book)
        return book

    def reindex_all(self):
        """Needed only for in-memory vector stores."""
        for b in self.store.books():
            if b["status"] == "ready":
                self.index.add_book(b["id"], b)
