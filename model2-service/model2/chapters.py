"""Chapter-at-a-time preparation: read the contents page, then locate only the chosen chapter.
Printed page numbers differ from PDF page numbers, so each heading is searched for from the printed
number forward. Nothing is guessed: if a heading is not found, the teacher is asked for the pages."""
import re
import pypdfium2 as pdfium
import pytesseract
from . import ingest, structure

FRONT, AHEAD, MATCH = 15, 20, 0.75

class NotFound(ValueError):
    pass

def page_count(pdf):
    return len(pdfium.PdfDocument(str(pdf)))

CONTENTS = r"ସୂଚୀ|ସୂଚିପତ୍ର|सूची|contents"
ENTRY = r"(?<!\d)(\d{1,2})\s*[.।]+\s*([^\d]{3,60}?)(?=[\s.…]+\d|\s*$)(?:[\s.…]+(\d{1,3})(?!\d))?"

def numbered_contents(pdf, pages, lang):
    """Contents printed as a numbered list ('1. Title ... 9'). Read again, sharper, so page numbers survive."""
    # candidate pages have several lines that begin "1.", "2." and so on (a coloured "Contents" banner is often not read)
    first = next((p["page"] for p in pages if sum(bool(re.match(r"\W*\d{1,2}\s*[.।]", l["text"])) for l in p["lines"]) >= 3), None)
    if not first:
        return [], 0
    doc, found, last = pdfium.PdfDocument(str(pdf)), [], 0
    for n in range(first, min(first + 6, len(doc) + 1)):
        img = doc[n - 1].render(scale=180 / 72).to_pil().convert("L")
        text = pytesseract.image_to_string(img, lang=lang, config=ingest._cfg(6))
        added = 0
        for line in text.splitlines():
            m = re.search(ENTRY, line)
            if m and int(m[1]) == len(found) + 1:  # only the next number in sequence
                found.append({"number": int(m[1]), "title": structure.clean(m[2]), "unit": None,
                              "printed": int(m[3]) if m[3] else None})
                added += 1
        if not found and not added:
            continue
        if not added:
            break
        if not last and (added < 3 or sum(bool(c["printed"]) for c in found) < added / 2):
            return [], 0  # a numbered list without page numbers is not a contents page
        last = n
    previous = 0
    for c in found:  # a number that is missing or goes backwards was misread
        if not c["printed"] or c["printed"] <= previous:
            c["printed"], c["estimated"] = previous + 1, True
        previous = c["printed"]
    return found, last

def _rescan_toc_pages(pdf, pages, lang, upto):
    """If chapter 1 is missing, retry earlier pages at 200 DPI psm=6 to catch boxed/table TOC layouts."""
    doc = pdfium.PdfDocument(str(pdf))
    rescanned = []
    for p in pages[:upto]:
        img = doc[p["page"] - 1].render(scale=200 / 72).to_pil().convert("L")
        text = pytesseract.image_to_string(img, lang=lang, config=ingest._cfg(6))
        lines = [{"text": ln.strip(), "top": idx / max(1, len(text.splitlines())), "h": 0.02, "conf": 80.0, "colour": 0.0}
                 for idx, ln in enumerate(text.splitlines()) if ln.strip()]
        # Merge new lines onto existing page without discarding already-read ones
        known = {l["text"] for l in p["lines"]}
        merged = list(p["lines"]) + [l for l in lines if l["text"] not in known]
        rescanned.append({**p, "lines": merged})
    return rescanned + pages[upto:]

def outline(pdf, work, lang="auto"):
    """Progressively scan front pages, ensuring earlier units/chapters aren't dropped."""
    total = page_count(pdf)
    limit = min(FRONT, total)
    all_pages, resolved_lang = [], lang
    units, chapters, toc_end = [], [], 0
    for end in (min(6, limit), min(10, limit), limit):
        start = len(all_pages) + 1
        if start > end:
            continue
        r = ingest.ingest(pdf, work, resolved_lang, page_range=(start, end), retry_low_text=True)
        resolved_lang = r["lang"]
        all_pages.extend(r["pages"])
        parsed, toc_end = structure.parse_toc(all_pages, resolved_lang)
        units, chapters = parsed if parsed else ([], [])
        if not chapters:
            units = []
            chapters, toc_end = numbered_contents(pdf, all_pages, resolved_lang)
        # If chapters start AFTER chapter 1 (e.g., Unit 3 only), retry the earlier front pages at 200 DPI psm=6
        if chapters and min(c["number"] for c in chapters) > 1:
            boosted = _rescan_toc_pages(pdf, all_pages, resolved_lang, min(len(all_pages), max(6, toc_end)))
            parsed2, toc_end2 = structure.parse_toc(boosted, resolved_lang)
            if parsed2 and parsed2[1] and len(parsed2[1]) > len(chapters):
                units, chapters = parsed2
                toc_end = toc_end2
                all_pages = boosted
        # Only stop early when we actually found chapter 1 AND scanned 1 page past the TOC
        has_ch1 = bool(chapters and min(c["number"] for c in chapters) == 1)
        if has_ch1 and toc_end and toc_end < len(all_pages):
            break
        if end == limit:
            break
    print(f"[model2] outline done: lang={resolved_lang}, scanned={len(all_pages)}/{total}, units={len(units)}, chapters={len(chapters)} ({[c['number'] for c in chapters]})", flush=True)
    return {**structure.detect_meta(all_pages), "language": resolved_lang, "pages": total, "units": units, "low_text_pages": [], "unlocated_chapters": [], "method": "chapter-at-a-time",
            "toc_end": toc_end, "outline": chapters}

def _read(pdf, work, lang, n):
    return ingest.ingest(pdf, work, lang, page_range=(n, n))["pages"][0]

def find_start(pdf, work, lang, chapter, after, total, gap=None):
    """PDF page where this chapter's heading is, looking from the printed page up to AHEAD pages on."""
    printed, title = chapter.get("printed"), chapter["title"]
    if not printed:
        raise NotFound(f"No page number was read for '{title}'")
    window = [n for n in range(printed, printed + AHEAD + 1) if after < n <= total]
    if gap is not None and printed + gap in window:  # try the gap seen before first
        window.remove(printed + gap)
        window.insert(0, printed + gap)

    def score(lines):
        return max((structure.sim(title, s) for s in lines if len(s) < 2.5 * len(title) + 15), default=0)

    for use_banner in (False, True):  # second pass only for titles printed over artwork
        plain = []
        for n in window:
            page = _read(pdf, work, lang, n)
            if structure.is_teacher_page(page):
                continue
            top = [l["text"] for l in page["lines"] if l["top"] < 0.4]
            if use_banner:
                top += ingest.banner_text(pdf, n, lang, work).splitlines()
            if score(top) >= MATCH:
                if any(re.search(structure.CHAPTER, s, re.I) for s in top):
                    return n
                plain.append(n)
        if plain:
            return min(plain)
    raise NotFound(f"Could not find the heading '{title}' near printed page {printed}")

def confirm_gap(pdf, work, book, i):
    """PDF page minus printed page, trusted only when two headings agree. One match alone can be an exercise
    page that repeats the title; artwork headings are often not read at all."""
    chapters, seen = book["outline"], []
    for c in chapters[i:] + chapters[:i]:
        if c.get("estimated"):
            continue
        try:
            gap = find_start(pdf, work, book["language"], c, book["toc_end"], book["pages"]) - c["printed"]
        except NotFound:
            continue
        if gap in seen:
            return gap
        seen.append(gap)
    return None

def locate(pdf, work, book, number):
    """(first, last, gap) in PDF pages for chapter `number`. The end is the page before the next chapter."""
    chapters, total = book["outline"], book["pages"]
    i = next((k for k, c in enumerate(chapters) if c["number"] == number), None)
    if i is None:
        raise NotFound(f"Chapter {number} is not in the contents list")
    gap = book.get("gap")
    if gap is None:
        gap = confirm_gap(pdf, work, book, i)
    if gap is None:
        raise NotFound("Could not match the contents page numbers to the PDF pages")

    def start_of(c, after):
        if c.get("estimated"):  # its printed number was not read, so its heading has to be found
            return find_start(pdf, work, book["language"], c, after, total, gap)
        page = c["printed"] + gap
        if not after < page <= total:
            raise NotFound(f"Page number of '{c['title']}' does not fit this PDF")
        return page

    start = start_of(chapters[i], book["toc_end"])
    end = total if i + 1 == len(chapters) else start_of(chapters[i + 1], start) - 1
    return start, end, gap

def prepare(pdf, work, book, number, page_range=None):
    """Returns the chapter with its sections. Only the pages of this chapter are kept."""
    entry = next((c for c in book["outline"] if c["number"] == number), None)
    if page_range:
        first, last = page_range
    else:
        first, last, book["gap"] = locate(pdf, work, book, number)
    pages = ingest.ingest(pdf, work, book["language"], page_range=(first, last))["pages"]
    for k, p in enumerate(pages[1:], 1):  # stop before a unit-introduction or teacher page
        if not page_range and (structure.is_teacher_page(p) or any(
                l["top"] < 0.3 and re.search(structure.UNIT, l["text"], re.I) and len(l["text"]) < 25 for l in p["lines"])):
            pages = pages[:k]
            break
    title = entry["title"] if entry else f"Pages {first}-{last}"
    sections = structure.sections_for(pages, 1, len(pages), title)
    if not sections:
        raise NotFound(f"No readable text found on pages {first}-{last}")
    cid = f"ch{number}"
    for j, s in enumerate(sections, 1):
        s["id"] = f"{cid}.s{j}"
    return {"number": number, "id": cid, "title": title, "unit": entry.get("unit") if entry else None,
            "start": pages[0]["page"], "end": pages[-1]["page"], "sections": sections}
