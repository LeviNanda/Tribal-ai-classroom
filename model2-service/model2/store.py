"""Books and sessions on disk (JSON + SQLite)."""
import json, sqlite3, re
from contextlib import closing
from pathlib import Path

class Store:
    def __init__(self, root):
        self.root = Path(root); (self.root / "books").mkdir(parents=True, exist_ok=True)
        self.db = self.root / "sessions.db"
        with closing(self._c()) as c, c:
            c.execute("create table if not exists s(id text primary key, data text)")
    def _c(self):
        return sqlite3.connect(self.db, timeout=30)
    def book_dir(self, book_id):
        if not re.fullmatch(r"[a-f0-9]{12}", book_id):
            raise KeyError("book")
        return self.root / "books" / book_id
    def save_book(self, book_id, obj):
        d = self.book_dir(book_id); d.mkdir(exist_ok=True)
        tmp = d / "book.tmp"; tmp.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8"); tmp.replace(d / "book.json")
    def book(self, book_id):
        f = self.book_dir(book_id) / "book.json"
        if not f.exists():
            raise KeyError("book")
        return json.loads(f.read_text(encoding="utf-8"))
    def books(self):
        return [json.loads(f.read_text(encoding="utf-8")) for f in (self.root / "books").glob("*/book.json")]
    def save_session(self, s):
        with closing(self._c()) as c, c:
            c.execute("replace into s values(?,?)", (s["id"], json.dumps(s, ensure_ascii=False)))
    def session(self, sid):
        with closing(self._c()) as c, c:
            row = c.execute("select data from s where id=?", (sid,)).fetchone()
        if not row:
            raise KeyError("session")
        return json.loads(row[0])
