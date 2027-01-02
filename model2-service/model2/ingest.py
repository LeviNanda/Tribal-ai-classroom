"""PDF -> page records. Uses the text layer when it is usable, otherwise Tesseract OCR."""
import csv, io, json, os, re
from pathlib import Path
import numpy as np
import pypdfium2 as pdfium
import pytesseract

os.environ.setdefault("OMP_THREAD_LIMIT", "1")
_cmd = os.getenv("TESSERACT_CMD") or r"C:\Program Files\Tesseract-OCR\tesseract.exe"
if os.path.exists(_cmd):
    pytesseract.pytesseract.tesseract_cmd = _cmd
DPI = 150
LOW_TEXT = 150  # characters; such pages are reported for human review
SCRIPTS = {"ori": (0x0B00, 0x0B7F), "hin": (0x0900, 0x097F), "ben": (0x0980, 0x09FF),
           "tam": (0x0B80, 0x0BFF), "tel": (0x0C00, 0x0C7F), "eng": (0x0041, 0x007A)}

def _cfg(psm=None):
    d = os.getenv("M2_TESSDATA")
    return (f'--tessdata-dir "{d}" ' if d else "") + (f"--psm {psm}" if psm else "")

def installed_langs():
    return [l for l in pytesseract.get_languages(config=_cfg()) if l in SCRIPTS]

def dominant_lang(text):
    n = {k: sum(a <= ord(c) <= b for c in text) for k, (a, b) in SCRIPTS.items()}
    return max(n, key=n.get)

def detect_ocr_lang(doc, sample=None):
    """OCR sample page(s) to detect script without loading too many LSTM models at once."""
    langs = installed_langs()
    if not langs:
        raise RuntimeError("No supported Tesseract language data is installed")
    # Check ori+eng first if installed to stay fast and safe on low-RAM hosts (e.g. 512 MB).
    fast = [l for l in ("ori", "eng") if l in langs]
    use_langs = fast if (sample is not None and len(fast) == 2) or len(langs) <= 2 else (fast or langs)
    pages = sample or [len(doc) // 2]
    text = ""
    for i in pages:
        img = doc[i].render(scale=DPI / 72).to_pil().convert("L")
        text += pytesseract.image_to_string(img, lang="+".join(use_langs), config=_cfg())
    lang = dominant_lang(text)
    if lang == "eng" and len(text.strip()) < 40 and len(langs) > len(use_langs):
        # Fallback if the sample page wasn't Odia or English
        for i in pages[:1]:
            img = doc[i].render(scale=DPI / 72).to_pil().convert("L")
            text += pytesseract.image_to_string(img, lang="+".join(langs), config=_cfg())
        lang = dominant_lang(text)
    return lang

def _colour_fraction(rgb, x, y, w, h):
    """Share of 'ink' pixels in a line box that are strongly coloured (used to spot headings)."""
    a = rgb[y:y + h, x:x + w].astype(int)
    if a.size == 0:
        return 0.0
    ink = a.min(axis=2) < 170
    sat = (a.max(axis=2) - a.min(axis=2)) > 90
    return float((ink & sat).sum() / max(1, ink.sum()))

def _ocr_lines(img, lang, psm=None):
    tsv = pytesseract.image_to_data(img.convert("L"), lang=lang, config=_cfg(psm))
    groups = {}
    for r in csv.DictReader(io.StringIO(tsv), delimiter="\t", quoting=csv.QUOTE_NONE):
        if r["level"] == "5" and (r["text"] or "").strip() and float(r["conf"]) > 20:
            groups.setdefault((r["block_num"], r["par_num"], r["line_num"]), []).append(r)
    rgb, out = np.asarray(img.convert("RGB")), []
    for words in groups.values():
        x = min(int(w["left"]) for w in words); y = min(int(w["top"]) for w in words)
        x2 = max(int(w["left"]) + int(w["width"]) for w in words)
        y2 = max(int(w["top"]) + int(w["height"]) for w in words)
        hs = sorted(int(w["height"]) for w in words)
        out.append({"text": " ".join(w["text"] for w in words), "top": y / img.height,
                    "h": hs[len(hs) // 2] / img.height,
                    "conf": sum(float(w["conf"]) for w in words) / len(words),
                    "colour": _colour_fraction(rgb, x, y, x2 - x, y2 - y)})
    return out

def _text_layer_lines(page):
    tp = page.get_textpage()
    if len(tp.get_text_range().strip()) < 100:
        return None
    _, height = page.get_size()
    lines = []
    for i in range(tp.count_rects()):
        l, b, r, t = tp.get_rect(i)
        s = " ".join(tp.get_text_bounded(l, b, r, t).split())
        if s:
            lines.append({"text": s, "top": 1 - t / height, "h": (t - b) / height, "conf": 100, "colour": 0})
    joined = " ".join(x["text"] for x in lines)
    if joined.count("\ufffd") > len(joined) * 0.02:  # broken font mapping
        return None
    return lines

def _write(path, obj):
    tmp = path.with_suffix(".tmp")  # atomic: an interrupted run never leaves half a page
    tmp.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)

def ingest(pdf_path, work_dir, lang="auto", progress=None, max_seconds=None, page_range=None, retry_low_text=True):
    """page_range=(first, last), 1-based PDF pages: only those are read. Resumable. Returns {lang, pages:[...], complete: bool}."""
    import time
    start, work = time.time(), Path(work_dir) / "pages"
    work.mkdir(parents=True, exist_ok=True)
    doc = pdfium.PdfDocument(str(pdf_path))
    meta = Path(work_dir) / "ocr_lang.txt"
    first, last = page_range or (1, len(doc))
    if not 1 <= first <= last <= len(doc):
        raise ValueError(f"Page range {first}-{last} is outside this {len(doc)}-page PDF")
    wanted = range(first - 1, last)
    if lang == "auto":
        if meta.exists():
            lang = meta.read_text()
        else:
            texts = [doc[i].get_textpage().get_text_range() for i in wanted[:20]]
            # scans often carry a watermark or web address on every page: that is not a text layer
            layer = "".join(t for t in texts if len(t.strip()) >= 100)
            lang = dominant_lang(layer) if len(layer.strip()) > 300 else detect_ocr_lang(doc, [wanted[len(wanted) // 2]] if page_range else None)
    meta.write_text(lang)
    pages = []
    for i in wanted:
        f = work / f"{i + 1:04d}.json"
        if not f.exists():
            if max_seconds and time.time() - start > max_seconds:
                return {"lang": lang, "pages": pages, "complete": False}
            t0 = time.time()
            lines, method = _text_layer_lines(doc[i]), "text"
            if lines is None:
                img = doc[i].render(scale=DPI / 72).to_pil()
                lines, method = _ocr_lines(img, lang), "ocr"
                if retry_low_text and sum(len(x["text"]) for x in lines) < LOW_TEXT:
                    # picture pages can defeat automatic segmentation: retry as one block
                    retry = _ocr_lines(img, lang, psm=6)
                    good = [x for x in retry if x["conf"] > 55 and len(x["text"]) > 5]
                    known = {x["text"] for x in lines}
                    add = [x for x in good if x["text"] not in known]
                    if add:
                        lines, method = lines + add, "ocr+retry"
            _write(f, {"page": i + 1, "method": method, "lines": lines,
                       "low_text": sum(len(x["text"]) for x in lines) < LOW_TEXT})
            print(f"[model2] page {i + 1}/{len(doc)} ({method}, lang={lang}, {time.time() - t0:.1f}s, {len(lines)} lines)", flush=True)
        pages.append(json.loads(f.read_text(encoding="utf-8")))
        if progress:
            progress(len(pages), len(wanted))
    return {"lang": lang, "pages": pages, "complete": True}

def banner_text(pdf_path, page_no, lang, work_dir):
    """Second pass over the top third of a page, for titles printed over artwork. Cached."""
    f = Path(work_dir) / "pages" / f"{page_no:04d}.banner"
    if f.exists():
        return f.read_text(encoding="utf-8")
    img = pdfium.PdfDocument(str(pdf_path))[page_no - 1].render(scale=DPI / 72).to_pil().convert("L")
    top = img.crop((0, 0, img.width, int(img.height * 0.36)))
    text = pytesseract.image_to_string(top, lang=lang, config=_cfg(6))
    tmp = f.with_suffix(".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(f)
    return text
