"""Automatic class / subject / unit / chapter / topic detection. Heuristic: teachers can edit results."""
import re, statistics
from difflib import SequenceMatcher

ORDINALS = {
    "ori": "ପ୍ରଥମ ଦ୍ଵିତୀୟ ତୃତୀୟ ଚତୁର୍ଥ ପଞ୍ଚମ ଷଷ୍ଠ ସପ୍ତମ ଅଷ୍ଟମ ନବମ ଦଶମ ଏକାଦଶ ଦ୍ଵାଦଶ ତ୍ରୟୋଦଶ ଚତୁର୍ଦ୍ଦଶ ପଞ୍ଚଦଶ".split(),
    "hin": "पहला दूसरा तीसरा चौथा पाँचवाँ छठा सातवाँ आठवाँ नौवाँ दसवाँ".split(),
    "eng": "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen".split()}
UNIT = r"(?:ଏକକ|इकाई|একক|unit)"
CHAPTER = r"(?:ପାଠ|अध्याय|पाठ|অধ্যায়|পাঠ|chapter|lesson)"
CLASSES = {1: "ପ୍ରଥମ|पहली|one|i", 2: "ଦ୍ଵିତୀୟ|ଦ୍ୱିତୀୟ|दूसरी|two|ii", 3: "ତୃତୀୟ|तीसरी|three|iii", 4: "ଚତୁର୍ଥ|चौथी|four|iv",
           5: "ପଞ୍ଚମ|पाँचवीं|five|v", 6: "ଷଷ୍ଠ|छठी|six|vi", 7: "ସପ୍ତମ|सातवीं|seven|vii", 8: "ଅଷ୍ଟମ|आठवीं|eight|viii",
           9: "ନବମ|नौवीं|nine|ix", 10: "ଦଶମ|दसवीं|ten|x"}
SUBJECTS = {"Environmental Studies": "ପରିବେଶ|पर्यावरण|environment", "Mathematics": "ଗଣିତ|गणित|math",
            "Science": "ବିଜ୍ଞାନ|विज्ञान|science", "English": "ଇଂରାଜୀ|english", "Odia": "ସାହିତ୍ୟ|ମାତୃଭାଷା",
            "Hindi": "ହିନ୍ଦୀ|हिन्दी", "Social Studies": "ସାମାଜିକ|ଇତିହାସ|सामाजिक|history|geography|social"}
ACTIVITY = r"କାମ|କାର୍ଯ୍ୟ|ଅଭ୍ୟାସ|ଆସ |ଲେଖ|କହିବା|କରିବା$|activity|exercise|let us|अभ्यास|आओ"
TEACHER = r"ଶିକ୍ଷକ|teacher|शिक्षक"

def clean(s):
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s\u0900-\u0DFF\u200c?!,'\-–।]", " ", s)).strip(" -–,'।")

def sim(needle, hay):
    """Best fuzzy match of needle anywhere inside hay, 0..1."""
    n, h = re.sub(r"[\W_]", "", needle.lower()), re.sub(r"[\W_]", "", hay.lower())
    # \W drops Indic vowel signs from both sides equally, which tolerates OCR slips
    if not n or not h:
        return 0.0
    if len(h) <= len(n):
        return SequenceMatcher(None, n, h).ratio()
    return max(SequenceMatcher(None, n, h[i:i + len(n)]).ratio() for i in range(len(h) - len(n) + 1))

def detect_meta(pages):
    front = " ".join(l["text"] for p in pages[:4] for l in p["lines"]).lower()
    cls = None
    for n, words in CLASSES.items():
        if re.search(rf"(?:{words})\s*(?:ଶ୍ରେଣୀ|कक्षा|standard)|(?:class|grade|कक्षा)\s*(?:{n}\b|(?:{words})\b)", front):
            cls = n
            break
    subject = next((s for s, pat in SUBJECTS.items() if re.search(pat, front)), None)
    title = max(pages[0]["lines"], key=lambda l: l["h"])["text"] if pages and pages[0]["lines"] else "Untitled"
    return {"class": cls, "subject": subject, "title": clean(title)}

def is_teacher_page(p):
    return any(l["top"] < 0.25 and len(l["text"]) < 45 and re.search(TEACHER, l["text"], re.I)
               and re.search(r"ସୂଚନା|note|guid|निर्देश|सूचना", l["text"], re.I) for l in p["lines"])

def parse_toc(pages, lang):
    words = ORDINALS.get(lang, ORDINALS["eng"])
    def ordinal(tok):
        best = max(range(len(words)), key=lambda i: SequenceMatcher(None, tok.lower(), words[i]).ratio())
        return best + 1 if SequenceMatcher(None, tok.lower(), words[best]).ratio() >= 0.75 else None
    ch_line = lambda l: bool(re.search(rf"{CHAPTER}\s*[\d୦-୯०-९]*\s*(?:[:.\-।]|\s)", l["text"], re.I))
    strong = [p for p in pages[:30] if sum(ch_line(l) for l in p["lines"]) >= 3 and not is_teacher_page(p)]
    if not strong:
        return [], 0
    by_no = {p["page"]: p for p in pages[:30]}
    run = [strong[0]]  # only the first contiguous run is the contents section
    for p in strong[1:]:
        if p["page"] == run[-1]["page"] + 1:
            run.append(p)
        elif p["page"] == run[-1]["page"] + 2 and (mid := by_no.get(run[-1]["page"] + 1)) and not is_teacher_page(mid):
            # Include a bridge page between two TOC pages (e.g. unit artwork/table page)
            run.extend([mid, p])
    # Also expand backwards/forwards to grab adjacent TOC pages with 1-2 chapters (e.g. Unit 1/2 before Unit 3)
    while (prev_p := by_no.get(run[0]["page"] - 1)) and not is_teacher_page(prev_p):
        hits = sum(ch_line(l) or bool(re.search(UNIT, l["text"], re.I)) for l in prev_p["lines"])
        if hits >= 2:
            run.insert(0, prev_p)
        else:
            break
    while (next_p := by_no.get(run[-1]["page"] + 1)) and not is_teacher_page(next_p):
        hits = sum(ch_line(l) or bool(re.search(UNIT, l["text"], re.I)) for l in next_p["lines"])
        if hits >= 2:
            run.append(next_p)
        else:
            break
    toc_pages = run
    units, chapters = [], []
    for p in toc_pages:
        for l in p["lines"]:
            t = l["text"].strip(" ।|.'\"")
            parts = t.split()
            if len(parts) < 2:
                continue
            m = re.match(rf"(?:{CHAPTER}|{UNIT})[\s\-:।.]*(\d+)\b", t, re.I)
            n = int(m.group(1)) if m else ordinal(parts[0]) or (ordinal(parts[1]) if re.match(rf"{CHAPTER}|{UNIT}", t, re.I) else None)
            if not n:
                continue
            num = re.search(r"[\s.…:\-](\d{1,3})(?:\s*[-–]\s*\d{1,3})?$", t) if len(parts) > 2 else None
            printed = int(num[1]) if num and not re.fullmatch(rf"(?:{CHAPTER}|{UNIT})[\s\-]*\d+", t, re.I) else None
            if not printed:  # page number in its own column on the same row
                printed = next((int(x["text"].strip(" .|।")) for x in p["lines"] if abs(x["top"] - l["top"]) < 0.012
                                and re.fullmatch(r"[\s.|।]*\d{1,3}[\s.|।]*", x["text"])), None)
            raw_title = t.split(":", 1)[1] if ":" in t else " ".join(parts[2:])
            cleaned = re.sub(r"(\s[\d୦-୯०-९A-Za-z+=.\-_%~°]{1,4})+$", "", " " + clean(raw_title)).strip(" :")
            title = re.sub(r"(\s\S)+$", "", cleaned).strip() or cleaned.strip()
            if re.search(UNIT, t, re.I):
                kind = "unit"
            elif re.search(CHAPTER, t, re.I):
                kind = "chapter"
            else:  # keyword garbled by OCR: decide from the numbering sequence
                kind = "chapter" if n == len(chapters) + 1 else "unit" if n == len(units) + 1 else None
            if kind == "unit":
                if not any(u["number"] == n for u in units):
                    units.append({"number": n, "title": title, "before_chapter": len(chapters)})
            elif kind == "chapter" and (same := next((c for c in chapters if c["number"] == n), None)):
                same["printed"] = same["printed"] or printed  # a short page is read twice: merge the two readings
                if not same["title"] and title:
                    same["title"] = title
            elif kind == "chapter" and title:
                chapters.append({"number": n, "title": title, "unit": len(units) or None, "printed": printed})
    chapters.sort(key=lambda c: c["number"])
    return [units, chapters], toc_pages[-1]["page"]

def locate(chapters, pages, after, banner):
    cursor, cache = after, {}
    for ch in chapters:
        ch["start"], best = None, (0.0, None)
        for p in pages[cursor:cursor + 40]:
            no = p["page"]
            if is_teacher_page(p):
                continue
            top = [l["text"] for l in p["lines"] if l["top"] < 0.4 and len(l["text"]) < 2.5 * len(ch["title"]) + 10]
            if banner:
                if no not in cache:
                    cache[no] = banner(no)
                top = top + cache[no].splitlines()
            if not any(re.search(CHAPTER, s, re.I) for s in top):
                continue
            score = max((sim(ch["title"], s) for s in top), default=0)
            if score > best[0]:
                best = (score, no)
            if score >= 0.72:
                break
        if best[0] >= 0.6:
            guides = [p["page"] for p in pages[max(cursor, best[1] - 4):best[1] - 1] if is_teacher_page(p)]
            ch["start"] = guides[-1] + 1 if guides else best[1]  # opener follows the unit guidance page
            cursor = best[1]
        ch["match"] = round(best[0], 2)

def sections_for(pages, start, end, chapter_title):
    body = [l["h"] for p in pages[start - 1:end] for l in p["lines"] if len(l["text"]) > 30]
    med = statistics.median(body) if body else 0.015
    secs = [{"title": chapter_title, "level": 1, "kind": "content", "pages": [pages[start - 1]["page"]], "text": ""}]
    for p in pages[start - 1:end]:
        for l in p["lines"]:
            t = l["text"].strip()
            if l["top"] < 0.08 or l["top"] > 0.93 or l["conf"] < 45 or len(t) < 2:
                continue  # running headers, page numbers, decoration noise
            tall, coloured = l["h"] > 1.18 * med, l["colour"] > 0.6
            name = re.sub(r"^(?:(?:\S{0,3}[\d୦-୯_]\S{0,3}|\S)\s)+", "", clean(t))  # drop icon noise
            heading = ((tall or coloured) and l["conf"] >= 75 and 5 <= len(name) <= 45 and len(name.split()) <= 7
                       and not t.endswith(("।", "|", "?", ",", "!", ".")) and SequenceMatcher(None, chapter_title.lower(), name.lower()).ratio() < 0.8
                       and not re.match(rf"{CHAPTER}\b", name, re.I))
            if heading:
                kind = ("teacher_note" if re.search(TEACHER, name, re.I) else
                        "activity" if re.search(ACTIVITY, name, re.I) else "content")
                secs.append({"title": name, "level": 1 if tall else 2, "kind": kind, "pages": [p["page"]], "text": ""})
            else:
                secs[-1]["text"] += t + " "
                if p["page"] not in secs[-1]["pages"]:
                    secs[-1]["pages"].append(p["page"])
    return [s for s in secs if len(s["text"]) >= 40]

def build_range(pages, lang):
    """A teacher-chosen page range becomes one chapter; no contents page is needed."""
    first, last = pages[0]["page"], pages[-1]["page"]
    title = f"Pages {first}-{last}"
    sections = sections_for(pages, 1, len(pages), title)
    if not sections:
        raise ValueError(f"No readable text found on pages {first}-{last}")
    for j, s in enumerate(sections, 1):
        s["id"] = f"ch1.s{j}"
    chapter = {"number": 1, "id": "ch1", "title": title, "unit": None, "start": first, "end": last, "sections": sections}
    return {**detect_meta(pages), "method": "page-range", "units": [], "chapters": [chapter], "unlocated_chapters": []}

def build(pages, lang, banner=None):
    parsed, toc_end = parse_toc(pages, lang)
    units, chapters = parsed if parsed else ([], [])
    method = "contents-page"
    if chapters:
        locate(chapters, pages, toc_end, banner)
    if not any(c.get("start") for c in chapters):
        units, chapters, method = [], [], "chapter-headings"
        for p in pages:
            for l in p["lines"]:
                m = re.match(rf"\s*{CHAPTER}\s*[\-:]?\s*(\d+)\s*[:.\-]?\s*(.*)", l["text"], re.I)
                if m and l["top"] < 0.4:
                    nxt = next((x["text"] for x in p["lines"] if x["top"] > l["top"]), "")
                    chapters.append({"number": int(m[1]), "title": clean(m[2] or nxt), "unit": None, "start": p["page"]})
                    break
    if not chapters:
        method = "page-blocks (no structure found: please review)"
        chapters = [{"number": i // 10 + 1, "title": f"Pages {i + 1}-{min(i + 10, len(pages))}", "unit": None, "start": i + 1}
                    for i in range(0, len(pages), 10)]
    found = [c for c in chapters if c.get("start")]
    for i, c in enumerate(found):
        end = found[i + 1]["start"] - 1 if i + 1 < len(found) else len(pages)
        for p in pages[c["start"]:end]:  # stop before a unit-introduction page
            if is_teacher_page(p) or any(l["top"] < 0.3 and re.search(rf"{UNIT}", l["text"], re.I) and len(l["text"]) < 25 for l in p["lines"]):
                end = p["page"] - 1
                break
        c.update(id=f"ch{c['number']}", end=end, sections=sections_for(pages, c["start"], end, c["title"]))
        for j, s in enumerate(c["sections"], 1):
            s["id"] = f"{c['id']}.s{j}"
    missing = [c["title"] for c in chapters if not c.get("start")]
    return {**detect_meta(pages), "method": method, "units": units, "chapters": found, "unlocated_chapters": missing}
