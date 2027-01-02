# Test results (Linux, Python 3.12, CPU, 21 December 2026)
Raw pytest log with the real book: `pytest_output.txt`.

- With the Odia PDF (page OCR reused from an earlier full run of the same code): **11 passed**.
- Clean virtual environment from the ZIP, without the PDF: **9 passed, 2 skipped**.
- `uvicorn` started and `/docs` returned HTTP 200.

## Class 3 Odia book (176 pages, all scanned, no text layer)
| Check | Result |
|---|---|
| Class / subject | 3 / Environmental Studies |
| Units | 4 of 4 |
| Chapter start pages vs printed contents | 12 of 12 (rules were tuned on this book, so this is not an estimate for other books) |
| Low-text pages | 43, 84, 112, 176, viewed by eye: worksheet, picture pages, blank notes |
| Off-book question (moon rocket) | refused |
| "How is hide-and-seek played?" | related passage from page 15 |
| "How many brothers does Sneha have?" | **failed**: says not found, although page 15 states two brothers |
| Fill-in-the-blank answer, right and wrong | marked correctly |

## OCR errors seen
The girl's name and the word for "name" are misread on page 15; the book title has one wrong vowel;
chapter 9's title has a wrong conjunct. No character accuracy was measured. A teacher should review text before class.

## Not tested
Any real LLM, semantic embeddings, real speech recognition, Windows, Colab, Docling, Santali output,
a second real textbook (the second books were small generated English PDFs, one digital and one scanned).
