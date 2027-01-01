"""python -m model2.cli ingest book.pdf | list | teach BOOK_ID ch1"""
import sys
from pathlib import Path
from .engine import Engine
from .teach import Classroom, select_sections, plan_lesson

def main(a):
    eng = Engine()
    if a[:1] == ["ingest"]:
        b = eng.process(eng.create_book(Path(a[1]).read_bytes(), a[1]))
        print(b["id"], b["status"], b.get("error", ""))
        for c in b.get("chapters", []):
            print(f"  {c['id']:5} pages {c['start']}-{c['end']}  {c['title']}")
        print("Low-text pages to check by eye:", b.get("low_text_pages"))
    elif a[:1] == ["list"]:
        for b in eng.store.books():
            print(b["id"], b["status"], b.get("title"), b["filename"])
    elif a[:1] == ["teach"]:
        book = eng.store.book(a[1])
        plan = plan_lesson(book, select_sections(book, [a[2]]), None, eng.llm)
        room = Classroom(Classroom.new(a[1], plan), eng.index, eng.llm)
        print("Enter = continue, ?question = doubt, q = finish")
        while room.d["state"] != "finished":
            ev = room.next()
            print("\nTeacher:", ev["text"])
            while room.d["state"] != "finished":
                line = input("> ").strip()
                if line == "q":
                    print(room.recap()["text"])
                elif line.startswith("?"):
                    r = room.doubt(line[1:]); print(r["text"], "\n", r["resume_text"])
                    continue
                elif room.d["state"] == "asking":
                    if not line:
                        continue
                    print("Teacher:", room.answer(line)["text"])
                break
            eng.store.save_session(room.d)
    else:
        print(__doc__)

if __name__ == "__main__":
    main(sys.argv[1:])
