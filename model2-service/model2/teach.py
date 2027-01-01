"""Lesson planning, questions, evaluation, doubts, recap and the classroom state machine."""
import re, time, uuid
from collections import Counter
from difflib import SequenceMatcher
import numpy as np
from .text import norm, words, sentences, same_stem

NAMES = {"or": "Odia", "en": "English", "hi": "Hindi", "sat": "Santali (Ol Chiki)"}
BOOK_LANG = {"ori": "or", "eng": "en", "hin": "hi"}
PHRASES = {
 "or": dict(intro="ପିଲାମାନେ, ଆଜି ଆମେ '{t}' ବିଷୟରେ ପଢ଼ିବା ।", topic="ଏବେ ଆମେ ପଢ଼ିବା: {t}", ask="ଖାଲି ସ୍ଥାନରେ କେଉଁ ଶବ୍ଦ ହେବ? {q}",
            correct="ବହୁତ ଭଲ! ତୁମ ଉତ୍ତର ଠିକ୍ ।", partial="ପ୍ରାୟ ଠିକ୍ । ସଠିକ୍ ଉତ୍ତର ହେଉଛି: {a}", incorrect="ଠିକ୍ ନୁହେଁ । ସଠିକ୍ ଉତ୍ତର ହେଉଛି: {a}",
            why="ବହିରେ ଲେଖାଅଛି: {e}", review="ଶିକ୍ଷକ ଏହି ଉତ୍ତରକୁ ଦେଖିବେ ।", nodoubt="ଏହି ପ୍ରଶ୍ନର ଉତ୍ତର ଏହି ବହିରେ ମିଳିଲା ନାହିଁ ।",
            book="ଏହା ସହ ଜଡ଼ିତ କଥା ବହିର ପୃଷ୍ଠା {p} ରେ ଅଛି: {e}", resume="ଏବେ ଆମେ ପୁଣି ପାଠକୁ ଫେରିବା ।", recap="ଆଜି ଆମେ ଯାହା ପଢ଼ିଲେ:"),
 "en": dict(intro="Today we will learn about '{t}'.", topic="Now let us read: {t}", ask="Which word fills the blank? {q}",
            correct="Well done! That is correct.", partial="Almost. The full answer is: {a}", incorrect="Not quite. The answer is: {a}",
            why="The book says: {e}", review="Your teacher will check this answer.", nodoubt="I could not find that in this book.",
            book="This related line is on page {p} of the book: {e}", resume="Let us go back to the lesson.", recap="Today we learned:"),
 "hi": dict(intro="आज हम '{t}' के बारे में पढ़ेंगे।", topic="अब पढ़ते हैं: {t}", ask="खाली जगह में कौन सा शब्द आएगा? {q}",
            correct="बहुत अच्छा! उत्तर सही है।", partial="लगभग सही। पूरा उत्तर है: {a}", incorrect="सही नहीं। उत्तर है: {a}",
            why="किताब में लिखा है: {e}", review="शिक्षक इस उत्तर को देखेंगे।", nodoubt="यह इस किताब में नहीं मिला।",
            book="इससे जुड़ी बात किताब के पृष्ठ {p} पर है: {e}", resume="अब पाठ पर लौटते हैं।", recap="आज हमने सीखा:")}

def select_sections(book, chapter_ids=(), section_ids=(), include_activities=False):
    out = []
    for ch in book["chapters"]:
        for s in ch["sections"]:
            picked = s["id"] in section_ids or (ch["id"] in chapter_ids and s["kind"] != "teacher_note"
                                                and (include_activities or s["kind"] == "content"))
            if picked:
                out.append({**s, "chapter_id": ch["id"], "chapter_title": ch["title"]})
    return out

def cloze(sentence, freq, avoid):
    cands = [w for w in norm(sentence).split() if w in words(sentence) and len(w) >= 3 and not w.isdigit()
             and freq[w] >= 2 and w not in avoid and w in sentence]
    if not cands or len(sentence.split()) < 5:
        return None
    answer = max(cands, key=lambda w: (len(w) / freq[w], len(w)))
    return {"question": sentence.replace(answer, "_____", 1), "answer": answer, "evidence": sentence, "type": "cloze"}

def plan_lesson(book, sections, language, llm):
    lang = language or BOOK_LANG.get(book.get("language"), "en")
    source = BOOK_LANG.get(book.get("language"))
    if lang != source and not llm.enabled:
        raise ValueError(f"Teaching in {NAMES.get(lang, lang)} from a {NAMES.get(source, source)} book needs an LLM "
                         "(set LLM_BASE_URL and LLM_MODEL)")
    if not sections:
        raise ValueError("No teachable sections selected")
    age = (book.get("class") or 5) + 5
    all_s = [s for sec in sections for s in sentences(sec["text"])]
    freq = Counter(w for s in all_s for w in words(s))
    steps, asked = [], set()
    for sec in sections:
        sents = sentences(sec["text"])
        if not sents:
            continue
        source_text = " ".join(sents)
        say, questions, generated = sents, [], False
        out = llm.json(f"You are a kind teacher of {age}-year-old children. Teach only what the book text says, in "
                       f"{NAMES.get(lang, lang)}. Keys: sentences (list of short sentences), question (string), answer (string).",
                       f"<book>{source_text}</book>")
        if out and isinstance(out.get("sentences"), list) and out["sentences"]:
            say, generated = [str(x) for x in out["sentences"]], True
            if out.get("question") and out.get("answer"):
                questions = [{"question": str(out["question"]), "answer": str(out["answer"]), "evidence": source_text, "type": "open"}]
        elif lang != source:
            raise ValueError("The LLM did not return a usable translation; lesson not created")
        if not questions:
            for s in sents:
                q = cloze(s, freq, asked)
                if q:
                    asked.add(q["answer"]); questions = [q]
                    break
        steps.append({"section_id": sec["id"], "title": sec["title"], "chapter": sec["chapter_title"], "pages": sec["pages"],
                      "sentences": say, "questions": questions, "llm_generated": generated})
    if not steps:
        raise ValueError("The selected sections contain no complete sentences to teach")
    return {"language": lang, "age": age, "title": steps[0]["chapter"], "steps": steps}

def evaluate(question, student, lang, llm, embedder):
    ref, ans = norm(question["answer"]), norm(student)
    if not ans:
        return {"verdict": "incorrect", "score": 0.0, "method": "empty", "needs_review": False}
    if ref == ans or (question["type"] == "cloze" and ref in ans.split()):
        return {"verdict": "correct", "score": 1.0, "method": "exact", "needs_review": False}
    out = llm.json("Judge a child's answer by meaning, against the book. Keys: verdict (correct|partial|incorrect), "
                   f"explanation (one simple sentence in {NAMES.get(lang, lang)}).",
                   f"<book>{question['evidence']}</book>\nQuestion: {question['question']}\nExpected: {question['answer']}\n"
                   f"<student>{student}</student>")
    if out and out.get("verdict") in ("correct", "partial", "incorrect"):
        return {"verdict": out["verdict"], "score": {"correct": 1.0, "partial": 0.5, "incorrect": 0.0}[out["verdict"]],
                "explanation": str(out.get("explanation", "")), "method": "llm", "needs_review": False}
    if question["type"] == "cloze":
        best = max(SequenceMatcher(None, ref, t).ratio() for t in ans.split() + [ans])
        stem = any(same_stem(ref, t) for t in ans.split())
        v = "partial" if best >= 0.7 or stem else "incorrect"
        return {"verdict": v, "score": 0.5 if v == "partial" else 0.0, "method": "spelling", "needs_review": False}
    if embedder.semantic:
        a, b = embedder.encode([question["answer"], student])
        score = float(np.dot(a, b))
        v = "correct" if score >= 0.93 else "partial" if score >= 0.86 else "incorrect"
        method = "embedding"  # cannot reliably detect negation, so never final
    else:
        r = words(question["answer"])
        score = sum(any(same_stem(x, y) for y in words(student)) for x in r) / max(1, len(r))
        v = "correct" if score >= 0.8 else "partial" if score >= 0.3 else "incorrect"
        method = "word-overlap"
    return {"verdict": v, "score": round(score, 2), "method": method, "needs_review": True}

def event(kind, text, lang, **extra):
    """The stable output contract that a presentation system can consume."""
    return {"type": kind, "text": text, "language": lang, "expects_response": kind == "question", **extra}

class Classroom:
    """state: teaching -> asking -> feedback -> teaching ... -> recap -> finished.
    The cursor (step, sentence) only moves in next(), so doubts never lose the position."""
    def __init__(self, data, index, llm):
        self.d, self.index, self.llm = data, index, llm

    @staticmethod
    def new(book_id, plan):
        return {"id": uuid.uuid4().hex[:12], "book_id": book_id, "plan": plan, "state": "teaching", "step": 0,
                "sentence": -2, "answers": [], "doubts": [], "history": [], "recap": None}

    def _p(self, key, **kw):
        return PHRASES.get(self.d["plan"]["language"], PHRASES["en"])[key].format(**kw)

    def _emit(self, ev):
        self.d["history"].append({"at": time.time(), **ev})
        return ev

    def _ev(self, kind, text, **extra):
        step = self.d["plan"]["steps"][min(self.d["step"], len(self.d["plan"]["steps"]) - 1)]
        return event(kind, text, self.d["plan"]["language"], section_id=step["section_id"], pages=step["pages"],
                     position={"step": self.d["step"], "sentence": self.d["sentence"]}, **extra)

    def next(self):
        d, plan = self.d, self.d["plan"]
        if d["state"] == "finished":
            return d["recap"]
        if d["state"] == "asking":  # repeat the open question
            return self._emit(self._ev("question", self._question_text()))
        if d["step"] >= len(plan["steps"]):
            return self.recap()
        step = plan["steps"][d["step"]]
        d["state"] = "teaching"
        d["sentence"] += 1
        if d["sentence"] == -1:
            key, title = ("intro", plan["title"]) if d["step"] == 0 else ("topic", step["title"])
            return self._emit(self._ev("dialogue", self._p(key, t=title)))
        if d["sentence"] < len(step["sentences"]):
            return self._emit(self._ev("dialogue", step["sentences"][d["sentence"]]))
        if d["sentence"] == len(step["sentences"]) and step["questions"]:
            d["state"] = "asking"
            return self._emit(self._ev("question", self._question_text()))
        d["step"], d["sentence"] = d["step"] + 1, -2
        return self.next()

    def _question_text(self):
        q = self.d["plan"]["steps"][self.d["step"]]["questions"][0]
        return self._p("ask", q=q["question"]) if q["type"] == "cloze" else q["question"]

    def answer(self, text):
        if self.d["state"] != "asking":
            raise ValueError("No question is waiting for an answer")
        q = self.d["plan"]["steps"][self.d["step"]]["questions"][0]
        res = evaluate(q, text, self.d["plan"]["language"], self.llm, self.index.embedder)
        msg = self._p(res["verdict"], a=q["answer"])
        if res["verdict"] != "correct":
            msg += " " + (res.get("explanation") or self._p("why", e=q["evidence"]))
        if res["needs_review"]:
            msg += " " + self._p("review")
        self.d["answers"].append({"section_id": self.d["plan"]["steps"][self.d["step"]]["section_id"],
                                  "question": q["question"], "student": text, "expected": q["answer"], **res})
        self.d["state"] = "feedback"
        return self._emit(self._ev("feedback", msg, evaluation=res))

    def doubt(self, text):
        """Interrupt at any time. Does not move the cursor."""
        hits = self.index.search(self.d["book_id"], text)
        lang, reply, sources, grounded, kind = self.d["plan"]["language"], None, [], False, "not_found"
        if hits:
            sources = [{"page": h["page"], "section_id": h["section_id"], "text": h["text"]} for h in hits]
            context = "\n".join(h["text"] for h in hits)
            out = self.llm.json(f"Answer a child's question in {NAMES.get(lang, lang)} using only the book text. Keys: "
                                "found (boolean), answer (string).", f"<book>{context}</book>\n<student>{text}</student>")
            if out and out.get("found") is True and out.get("answer"):
                reply, grounded, kind = str(out["answer"]), True, "llm_answer"
            elif out is None:  # offline: show the closest statement, labelled as a passage, not an answer
                q = words(text)
                overlap = lambda s: sum(any(same_stem(x, y) for y in words(s)) for x in q) / max(1, len(q))
                cands = [(overlap(s), h["page"], s) for h in hits for s in sentences(h["text"]) if not s.rstrip().endswith("?")]
                best = max(cands, key=lambda c: c[0], default=None)
                if best and best[0] > 0.5:
                    reply, grounded, kind = self._p("book", p=best[1], e=best[2]), True, "related_passage"
        if not grounded:
            reply, sources = self._p("nodoubt"), []
        self.d["doubts"].append({"question": text, "answer": reply, "grounded": grounded, "answer_type": kind})
        return self._emit(self._ev("doubt_answer", reply, grounded=grounded, answer_type=kind, sources=sources, resume_text=self._p("resume")))

    def recap(self):
        d = self.d
        steps = d["plan"]["steps"]
        covered = steps[:d["step"]]
        if d["sentence"] >= 0 and d["step"] < len(steps):  # current topic: only the sentences already delivered
            cur = steps[d["step"]]
            covered.append({**cur, "sentences": cur["sentences"][:d["sentence"] + 1]})
        points = [max([x for x in s["sentences"] if not x.rstrip().endswith("?")] or s["sentences"], key=lambda x: len(words(x)))
                  for s in covered if s["sentences"]][:6]
        text = self._p("recap") + "\n" + "\n".join(f"- {p}" for p in points)
        d["state"] = "finished"
        d["recap"] = self._ev("recap", text, points=points, topics=[s["title"] for s in covered],
                              score={"asked": len(d["answers"]), "correct": sum(a["verdict"] == "correct" for a in d["answers"])},
                              revise=sorted({a["section_id"] for a in d["answers"] if a["verdict"] != "correct"}),
                              doubts=[x["question"] for x in d["doubts"]])
        return self._emit(d["recap"])
