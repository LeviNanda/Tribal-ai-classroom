---
title: Tribal AI Model 2
emoji: 📚
colorFrom: yellow
colorTo: red
sdk: docker
app_port: 7860
pinned: false
---

# Model 2: Universal AI Teaching Intelligence Engine

Upload a textbook, pick chapters or topics, run an interactive lesson over an API. No training per book.
Independent of Model 1: no avatar, video, lip-sync or voice synthesis.

## What works, and at what level
| Feature | Default (offline) | With optional models |
|---|---|---|
| PDF text / OCR | pypdfium2 + Tesseract (tested on Odia and English) | |
| Structure | contents page, headings, colour (heuristic, teacher-editable) | |
| Retrieval | Qdrant, one collection per book, **lexical** vectors | multilingual-e5 (untested) |
| Teaching | reads textbook sentences one by one, book's language only | LLM simplifies/translates (untested with a real model) |
| Questions | fill-in-the-blank from the text | open questions (LLM) |
| Evaluation | exact / spelling match; **not semantic** | semantic (LLM judge) |
| Doubts | shows a related passage, or says not found | answers from retrieved text (LLM) |
| Voice | mock mode | Whisper (en/hi), IndicConformer (Odia) (both untested) |

For semantic evaluation and natural age-appropriate teaching you must connect an LLM.

## Google Colab
See `notebooks/README_COLAB.md`.

## Windows
1. Install Python 3.10 to 3.12.
2. Install Tesseract 5 (UB Mannheim installer), default folder. Add `ori.traineddata` (from the
   `tesseract-ocr/tessdata_best` GitHub repo) to `C:\Program Files\Tesseract-OCR\tessdata`, alongside `eng`.
3. Run `setup_windows.bat`, then `run_windows.bat`. Open http://127.0.0.1:8000/docs
(The Windows scripts have not been run on a Windows machine.)

## Linux
    sudo apt install tesseract-ocr tesseract-ocr-ori
    pip install -r requirements.txt
    uvicorn model2.api:create_app --factory

## API flow
Chapter at a time: `POST /books` with `chapters_first=true`, poll until `status` is `outline`, show `outline`,
then `POST /books/{id}/chapters/{number}/prepare`. If it answers 422, or `status` is `needs_pages`, call it again with
`?first_page=..&last_page=..`. Then start a session with `chapter_ids: ["ch{number}"]`.

Whole book:
1. `POST /books` (file, ocr_lang=auto|ori|eng|hin...) then poll `GET /books/{id}` until `ready` (a 176-page scan takes several minutes).
   To prepare only one chapter, also send `first_page` and `last_page` (PDF page numbers).
2. Review: `GET /books/{id}?include_text=true`. Check `low_text_pages` by eye.
   Fix OCR errors: `PATCH /books/{id}/titles`, `PUT /books/{id}/sections/{sid}/text`.
3. `POST /sessions` `{"book_id":..,"chapter_ids":["ch1"]}` (or `section_ids`; `language`: or|en|hi|sat).
4. Loop `POST /sessions/{sid}/next`. On `type=question` send `/answer` `{"text":..}` or `/voice` (audio, intent, mock_text).
5. Any time: `/doubt`; the next `/next` continues from the same sentence.
6. `/recap` (also automatic at the end). `GET /sessions/{sid}` returns state and history.

Text-only classroom (stop the server first; the local vector store allows one process):

    python -m model2.cli ingest book.pdf
    python -m model2.cli teach BOOK_ID ch1         # ?text = doubt, q = finish

## Output contract (for any presentation system)
    {"type":"dialogue|question|feedback|doubt_answer|recap","text":"...","language":"or",
     "expects_response":false,"section_id":"ch1.s1","pages":[15],"position":{"step":0,"sentence":2}}

## Settings (environment variables)
| Name | Meaning |
|---|---|
| `LLM_BASE_URL`, `LLM_MODEL` | OpenAI-compatible server, e.g. Ollama `http://localhost:11434/v1` with a Gemma 4 model |
| `LLM_API_KEY` | optional bearer token for hosted LLM servers |
| `M2_EMBEDDER=e5` | semantic embeddings. Re-upload or correct a section to re-index existing books |
| `M2_STT` | `mock` (default), `whisper`, `indic` |
| `QDRANT_URL` | use a Qdrant server instead of the local folder |
| `M2_DATA`, `M2_API_KEY`, `M2_MAX_UPLOAD_MB`, `M2_TESSDATA`, `TESSERACT_CMD` | storage, auth, limits, OCR paths |

## Tests
    pytest
    set M2_TEST_PDF=C:\path\3rd_EvsP.pdf    (Linux: export) then pytest  # full OCR, several minutes
